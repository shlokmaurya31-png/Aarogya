import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { describe, expect, it } from "vitest";
import { b64url, bindingOf, relyingParty, verifyAssertion, verifyRegistration, WebAuthnError } from "./webauthn";

/** Command centre §16.4: registration and assertion against authenticators simulated here (ES256, EdDSA, RS256). */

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

type Alg = -7 | -8 | -257;
function authenticator(alg: Alg) {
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

const RP = relyingParty("console.localhost:3100", null);
const fail = (f: () => unknown) => { try { f(); return "no error"; } catch (e) { return e instanceof WebAuthnError ? e.code : String(e); } };

describe.each([-7, -8, -257] as const)("WebAuthn with algorithm %i", (alg) => {
  it("registers, then asserts with an increasing counter", () => {
    const a = authenticator(alg);
    const c1 = randomBytes(32);
    const reg = verifyRegistration(a.create(c1, RP.origin, RP.rpId), { challenge: c1, ...RP });
    expect(reg.credentialId.equals(a.credentialId)).toBe(true);
    expect(reg.alg).toBe(alg);
    const c2 = randomBytes(32);
    a.setCounter(1);
    expect(verifyAssertion(a.get(c2, RP.origin, RP.rpId), { challenge: c2, ...RP }, { publicKey: reg.publicKey, signCount: 0 }).signCount).toBe(1);
  });
});

describe("WebAuthn refusals", () => {
  const a = authenticator(-7);
  const c = randomBytes(32);
  const reg = verifyRegistration(a.create(c, RP.origin, RP.rpId), { challenge: c, ...RP });
  const stored = { publicKey: reg.publicKey, signCount: 5 };
  it("another challenge (a replay or an assertion for another action)", () => {
    a.setCounter(6);
    expect(fail(() => verifyAssertion(a.get(randomBytes(32), RP.origin, RP.rpId), { challenge: c, ...RP }, stored))).toBe("CHALLENGE");
  });
  it("another origin", () => { a.setCounter(6); expect(fail(() => verifyAssertion(a.get(c, "https://evil.example", RP.rpId), { challenge: c, ...RP }, stored))).toBe("ORIGIN"); });
  it("another relying party", () => { a.setCounter(6); expect(fail(() => verifyAssertion(a.get(c, RP.origin, "evil.example"), { challenge: c, ...RP }, stored))).toBe("RP_ID"); });
  it("no user verification", () => { a.setCounter(6); expect(fail(() => verifyAssertion(a.get(c, RP.origin, RP.rpId, 0x01), { challenge: c, ...RP }, stored))).toBe("USER_VERIFICATION"); });
  it("a counter that didn't go up (a cloned key)", () => { a.setCounter(5); expect(fail(() => verifyAssertion(a.get(c, RP.origin, RP.rpId), { challenge: c, ...RP }, stored))).toBe("COUNTER"); });
  it("a signature by another key", () => {
    const other = authenticator(-7); other.setCounter(9);
    expect(fail(() => verifyAssertion(other.get(c, RP.origin, RP.rpId), { challenge: c, ...RP }, stored))).toBe("SIGNATURE");
  });
  it("a registration response used as an assertion", () => {
    const r = a.create(c, RP.origin, RP.rpId);
    expect(fail(() => verifyAssertion({ clientDataJSON: r.clientDataJSON, authenticatorData: "", signature: "" }, { challenge: c, ...RP }, stored))).toBe("CLIENT_DATA_TYPE");
  });
});

describe("relying party and binding", () => {
  it("uses the host name as rp id; https except on localhost", () => {
    expect(relyingParty("console.aarogya.internal", null)).toEqual({ rpId: "console.aarogya.internal", origin: "https://console.aarogya.internal" });
    expect(relyingParty("console.localhost:3100", "http")).toEqual({ rpId: "console.localhost", origin: "http://console.localhost:3100" });
  });
  it("binds to the kind and the parameters, in any key order", () => {
    expect(bindingOf("ORG_SUSPEND", { organizationId: "a" })).not.toBe(bindingOf("ORG_OFFBOARD", { organizationId: "a" }));
    expect(bindingOf("LANGUAGE_ON", { a: 1, b: 2 })).toBe(bindingOf("LANGUAGE_ON", { b: 2, a: 1 }));
  });
});
