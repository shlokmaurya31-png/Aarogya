import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authenticator } from "../../../scripts/lib/softAuthenticator";
import { bindingOf, relyingParty, verifyAssertion, verifyRegistration, WebAuthnError } from "./webauthn";

/** Command centre §16.4: registration and assertion against authenticators simulated here (ES256, EdDSA, RS256). */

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
