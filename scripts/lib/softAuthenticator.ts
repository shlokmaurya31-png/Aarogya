import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

/**
 * Command centre §16.4: a software authenticator for tests and gates (ES256, EdDSA or RS256). It makes registration
 * and assertion responses exactly as a browser would hand them to the console (base64url strings). Test use only.
 */
const b64url = (b: Buffer) => b.toString("base64url");
// A tiny CBOR encoder, enough for an attestation object and a COSE key.
function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    if (n < 65536) { const b = Buffer.alloc(3); b[0] = (major << 5) | 25; b.writeUInt16BE(n, 1); return b; }
    const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b;
  };
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const s = Buffer.from(v, "utf8"); return Buffer.concat([head(3, s.length), s]); }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("unsupported");
}
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest();

export type Alg = -7 | -8 | -257;
export function authenticator(alg: Alg) {
  const pair = alg === -7 ? generateKeyPairSync("ec", { namedCurve: "P-256" }) : alg === -8 ? generateKeyPairSync("ed25519") : generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = pair.publicKey.export({ format: "jwk" }) as Record<string, string>;
  const b = (s: string) => Buffer.from(s, "base64url");
  const cose = alg === -7 ? new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, b(jwk.x)], [-3, b(jwk.y)]])
    : alg === -8 ? new Map<number, unknown>([[1, 1], [3, -8], [-1, 6], [-2, b(jwk.x)]])
    : new Map<number, unknown>([[1, 3], [3, -257], [-1, b(jwk.n)], [-2, b(jwk.e)]]);
  const credentialId = randomBytes(32);
  let counter = 0;
  const authData = (rpId: string, flags: number, attested: boolean) => {
    const head = Buffer.alloc(37); sha(rpId).copy(head, 0); head[32] = flags | (attested ? 0x40 : 0); head.writeUInt32BE(counter, 33);
    if (!attested) return head;
    const len = Buffer.alloc(2); len.writeUInt16BE(credentialId.length);
    return Buffer.concat([head, Buffer.alloc(16), len, credentialId, cbor(cose)]);
  };
  const clientData = (type: string, challenge: Buffer, origin: string) => Buffer.from(JSON.stringify({ type, challenge: b64url(challenge), origin, crossOrigin: false }));
  return {
    credentialId,
    setCounter: (n: number) => { counter = n; },
    create(challenge: Buffer, origin: string, rpId: string, flags = 0x05) {
      return { clientDataJSON: b64url(clientData("webauthn.create", challenge, origin)), attestationObject: b64url(cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData(rpId, flags, true)]]))) };
    },
    get(challenge: Buffer, origin: string, rpId: string, flags = 0x05) {
      const cd = clientData("webauthn.get", challenge, origin);
      const ad = authData(rpId, flags, false);
      const data = Buffer.concat([ad, sha(cd)]);
      const signature = alg === -8 ? sign(null, data, pair.privateKey as KeyObject) : sign("sha256", data, alg === -7 ? { key: pair.privateKey, dsaEncoding: "der" } : pair.privateKey);
      return { clientDataJSON: b64url(cd), authenticatorData: b64url(ad), signature: b64url(signature) };
    },
  };
}

