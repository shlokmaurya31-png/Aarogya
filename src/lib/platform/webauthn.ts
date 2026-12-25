import { createHash, createPublicKey, timingSafeEqual, verify as cryptoVerify, type KeyObject } from "node:crypto";

/**
 * Command centre §16.3: WebAuthn (passkeys and hardware security keys) for platform staff, verified here with node's
 * own crypto (no new dependency). Attestation "none": we check that the key is bound to this site and to a person
 * who verified themselves on it, not which maker built it.
 *
 *   registration  clientDataJSON (type webauthn.create, our challenge, our origin) + attestationObject (CBOR:
 *                 authData with the attested credential: id and COSE public key)
 *   assertion     clientDataJSON (type webauthn.get, …) + authenticatorData + signature over
 *                 authenticatorData ‖ SHA-256(clientDataJSON), checked with the stored public key
 *
 * Both require: the rp id hash, user presence (UP) and user verification (UV) flags, and — for assertions — a sign
 * counter that increases whenever the authenticator reports one (a cloned key shows up as a counter that doesn't).
 * Algorithms: ES256 (-7), EdDSA (-8), RS256 (-257).
 */
export const COSE_ALGS = [-7, -8, -257] as const;

export class WebAuthnError extends Error {
  constructor(readonly code: string) { super(code); }
}

export const b64url = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64url");
export const fromB64url = (s: string) => Buffer.from(String(s ?? ""), "base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();

// ── A minimal CBOR decoder (RFC 8949: the subset WebAuthn uses) ──────────────────────────────────────────────────
type Cbor = number | bigint | string | boolean | null | undefined | Buffer | Cbor[] | Map<Cbor, Cbor>;
export function decodeCbor(buf: Buffer, start = 0): { value: Cbor; end: number } {
  let p = start;
  const need = (n: number) => { if (p + n > buf.length) throw new WebAuthnError("CBOR_TRUNCATED"); };
  const len = (info: number): number => {
    if (info < 24) return info;
    if (info === 24) { need(1); return buf[p++]; }
    if (info === 25) { need(2); const v = buf.readUInt16BE(p); p += 2; return v; }
    if (info === 26) { need(4); const v = buf.readUInt32BE(p); p += 4; return v; }
    if (info === 27) { need(8); const v = buf.readBigUInt64BE(p); p += 8; if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new WebAuthnError("CBOR_TOO_BIG"); return Number(v); }
    throw new WebAuthnError("CBOR_INDEFINITE");
  };
  const item = (depth: number): Cbor => {
    if (depth > 16) throw new WebAuthnError("CBOR_DEEP");
    need(1);
    const b = buf[p++], major = b >> 5, info = b & 31;
    switch (major) {
      case 0: return len(info);
      case 1: return -1 - len(info);
      case 2: { const n = len(info); need(n); const v = Buffer.from(buf.subarray(p, p + n)); p += n; return v; }
      case 3: { const n = len(info); need(n); const v = buf.toString("utf8", p, p + n); p += n; return v; }
      case 4: { const n = len(info); if (n > 1000) throw new WebAuthnError("CBOR_BIG"); return Array.from({ length: n }, () => item(depth + 1)); }
      case 5: { const n = len(info); if (n > 1000) throw new WebAuthnError("CBOR_BIG"); const m = new Map<Cbor, Cbor>(); for (let i = 0; i < n; i++) { const k = item(depth + 1); m.set(k, item(depth + 1)); } return m; }
      case 7: return info === 20 ? false : info === 21 ? true : info === 22 ? null : info === 23 ? undefined : (() => { throw new WebAuthnError("CBOR_SIMPLE"); })();
      default: throw new WebAuthnError("CBOR_TAG");
    }
  };
  const value = item(0);
  return { value, end: p };
}

// ── COSE public keys → node KeyObjects ───────────────────────────────────────────────────────────────────────────
export function coseToKey(cose: Buffer): { key: KeyObject; alg: number } {
  const m = decodeCbor(cose).value;
  if (!(m instanceof Map)) throw new WebAuthnError("COSE_KEY");
  const kty = m.get(1), alg = m.get(3) as number;
  const bytes = (k: number) => { const v = m.get(k); if (!Buffer.isBuffer(v)) throw new WebAuthnError("COSE_KEY"); return b64url(v); };
  if (!(COSE_ALGS as readonly number[]).includes(alg)) throw new WebAuthnError("COSE_ALG");
  if (kty === 2 && alg === -7 && m.get(-1) === 1) return { alg, key: createPublicKey({ key: { kty: "EC", crv: "P-256", x: bytes(-2), y: bytes(-3) }, format: "jwk" }) };
  if (kty === 1 && alg === -8 && m.get(-1) === 6) return { alg, key: createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: bytes(-2) }, format: "jwk" }) };
  if (kty === 3 && alg === -257) return { alg, key: createPublicKey({ key: { kty: "RSA", n: bytes(-1), e: bytes(-2) }, format: "jwk" }) };
  throw new WebAuthnError("COSE_KEY");
}

// ── authenticator data ───────────────────────────────────────────────────────────────────────────────────────────
export interface AuthData { rpIdHash: Buffer; up: boolean; uv: boolean; signCount: number; credentialId?: Buffer; publicKey?: Buffer }
export function parseAuthData(a: Buffer): AuthData {
  if (a.length < 37) throw new WebAuthnError("AUTH_DATA");
  const flags = a[32];
  const out: AuthData = { rpIdHash: a.subarray(0, 32), up: !!(flags & 0x01), uv: !!(flags & 0x04), signCount: a.readUInt32BE(33) };
  if (flags & 0x40) { // attested credential data
    if (a.length < 55) throw new WebAuthnError("AUTH_DATA");
    const n = a.readUInt16BE(53);
    if (n > 1023 || a.length < 55 + n) throw new WebAuthnError("AUTH_DATA");
    out.credentialId = Buffer.from(a.subarray(55, 55 + n));
    const { end } = decodeCbor(a, 55 + n);
    out.publicKey = Buffer.from(a.subarray(55 + n, end));
  }
  return out;
}

export interface Expected { challenge: Buffer; origin: string; rpId: string }

function checkClientData(clientDataJSON: Buffer, type: "webauthn.create" | "webauthn.get", e: Expected) {
  let c: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean };
  try { c = JSON.parse(clientDataJSON.toString("utf8")); } catch { throw new WebAuthnError("CLIENT_DATA"); }
  if (c.type !== type) throw new WebAuthnError("CLIENT_DATA_TYPE");
  const got = fromB64url(c.challenge ?? "");
  if (got.length !== e.challenge.length || !timingSafeEqual(got, e.challenge)) throw new WebAuthnError("CHALLENGE");
  if (c.origin !== e.origin) throw new WebAuthnError("ORIGIN");
  if (c.crossOrigin === true) throw new WebAuthnError("CROSS_ORIGIN");
}
function checkAuth(ad: AuthData, e: Expected) {
  if (!timingSafeEqual(ad.rpIdHash, sha256(e.rpId))) throw new WebAuthnError("RP_ID");
  if (!ad.up) throw new WebAuthnError("USER_PRESENCE");
  if (!ad.uv) throw new WebAuthnError("USER_VERIFICATION");
}

/** A registration response, verified: the new credential's id, COSE public key and counter. */
export function verifyRegistration(r: { clientDataJSON: string; attestationObject: string }, e: Expected): { credentialId: Buffer; publicKey: Buffer; signCount: number; alg: number } {
  checkClientData(fromB64url(r.clientDataJSON), "webauthn.create", e);
  const att = decodeCbor(fromB64url(r.attestationObject)).value;
  if (!(att instanceof Map) || !Buffer.isBuffer(att.get("authData"))) throw new WebAuthnError("ATTESTATION");
  const ad = parseAuthData(att.get("authData") as Buffer);
  checkAuth(ad, e);
  if (!ad.credentialId || !ad.publicKey) throw new WebAuthnError("NO_CREDENTIAL");
  const { alg } = coseToKey(ad.publicKey); // refuses an algorithm we don't accept
  return { credentialId: ad.credentialId, publicKey: ad.publicKey, signCount: ad.signCount, alg };
}

/** An assertion, verified against the stored key: the new counter (the caller stores it). */
export function verifyAssertion(r: { clientDataJSON: string; authenticatorData: string; signature: string }, e: Expected, stored: { publicKey: Buffer; signCount: number }): { signCount: number } {
  const cd = fromB64url(r.clientDataJSON);
  checkClientData(cd, "webauthn.get", e);
  const raw = fromB64url(r.authenticatorData);
  const ad = parseAuthData(raw);
  checkAuth(ad, e);
  const { key, alg } = coseToKey(stored.publicKey);
  const data = Buffer.concat([raw, sha256(cd)]);
  const sig = fromB64url(r.signature);
  const ok = alg === -8 ? cryptoVerify(null, data, key, sig) : cryptoVerify("sha256", data, alg === -7 ? { key, dsaEncoding: "der" } : key, sig);
  if (!ok) throw new WebAuthnError("SIGNATURE");
  // Counter: 0 and 0 means the authenticator keeps none (platform passkeys); otherwise it must go up.
  if ((ad.signCount !== 0 || stored.signCount !== 0) && ad.signCount <= stored.signCount) throw new WebAuthnError("COUNTER");
  return { signCount: ad.signCount };
}

/** The relying party for a console request: rp id = the host's name, origin = scheme://host[:port]. */
export function relyingParty(host: string, proto: string | null): { rpId: string; origin: string } {
  const h = host.toLowerCase().trim();
  const name = h.startsWith("[") ? h.slice(0, h.indexOf("]") + 1) : h.split(":")[0];
  const local = name === "localhost" || name.endsWith(".localhost") || name === "127.0.0.1";
  const scheme = proto === "https" || !local ? "https" : (proto ?? "http");
  return { rpId: name, origin: `${scheme}://${h}` };
}

/** What a WebAuthn step-up is bound to: the action's kind and canonical parameters. */
export function bindingOf(kind: string, params: Record<string, unknown>): string {
  const canon = JSON.stringify(Object.fromEntries(Object.keys(params).sort().map((k) => [k, params[k]])));
  return sha256(`${kind}\n${canon}`).toString("hex");
}
