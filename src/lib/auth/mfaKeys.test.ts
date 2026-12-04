import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { MfaKeyError, localTestKeys, mfaKeyFor, openMfaSecret, sealMfaSecret, sealWith } from "./mfaKeys";

const k = (n: number) => randomBytes(32).toString("base64") + "".padEnd(n * 0, "");

describe("RAG Phase 8b, decision 2a: the authenticator key", () => {
  it("seals with the current version and opens with the version stored beside it", () => {
    const env = { MFA_ENCRYPTION_KEY_1: k(1), MFA_ENCRYPTION_KEY_2: k(2), MFA_ENCRYPTION_KEY_VERSION: "2", NODE_ENV: "production" };
    const secret = randomBytes(20);
    const s = sealMfaSecret(secret, env);
    expect(s.version).toBe(2);
    expect(openMfaSecret(s.sealed, 2, env).equals(secret)).toBe(true);
    expect(() => openMfaSecret(s.sealed, 1, env)).toThrow();
  });
  it("does not depend on AUTH_SECRET: a new AUTH_SECRET opens the same secret", () => {
    const base = { MFA_ENCRYPTION_KEY_1: k(1), NODE_ENV: "production" };
    const s = sealMfaSecret(randomBytes(20), { ...base, AUTH_SECRET: "old-secret-old-secret-old-secret" });
    expect(() => openMfaSecret(s.sealed, s.version, { ...base, AUTH_SECRET: "a-completely-different-auth-secret" })).not.toThrow();
  });
  it("legacy rows (version null) open with the AUTH_SECRET-derived key only", () => {
    const env = { AUTH_SECRET: "legacy-auth-secret-legacy-auth-secret", NODE_ENV: "production" };
    const secret = randomBytes(20);
    const sealed = sealWith(secret, mfaKeyFor(null, env));
    expect(openMfaSecret(sealed, null, env).equals(secret)).toBe(true);
  });
  it("production refuses a missing or malformed key; development has a fixed key for version 1 only", () => {
    expect(() => mfaKeyFor(1, { NODE_ENV: "production" })).toThrow(MfaKeyError);
    expect(() => mfaKeyFor(1, { VERCEL_ENV: "production" })).toThrow(MfaKeyError);
    expect(() => mfaKeyFor(1, { MFA_ENCRYPTION_KEY_1: Buffer.alloc(16).toString("base64") })).toThrow(/32 bytes/);
    expect(mfaKeyFor(1, { NODE_ENV: "development" })).toHaveLength(32);
    expect(() => mfaKeyFor(2, { NODE_ENV: "development" })).toThrow(MfaKeyError);
  });
  it("local test keys only for local databases, and never over a configured key", () => {
    expect(localTestKeys({ DATABASE_URL: "postgresql://u:p@localhost:5432/x" }).MFA_ENCRYPTION_KEY_1).toBeTruthy();
    // Never over a configured key: neither the MFA key nor the Scan-and-Share QR secret is replaced when set.
    expect(localTestKeys({ DATABASE_URL: "postgresql://u:p@localhost:5432/x", MFA_ENCRYPTION_KEY_1: "set", SCAN_SHARE_QR_SECRET: "set" })).toEqual({});
    expect(localTestKeys({ DATABASE_URL: "postgresql://u:p@localhost:5432/x", MFA_ENCRYPTION_KEY_1: "set" })).toEqual({ SCAN_SHARE_QR_SECRET: "aarogya-scan-share-dev" });
    expect(() => localTestKeys({ DATABASE_URL: "postgresql://u:p@db.example.invalid:5432/x" })).toThrow(MfaKeyError);
  });
});
