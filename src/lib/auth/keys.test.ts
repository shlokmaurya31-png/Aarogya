import { describe, it, expect } from "vitest";
import { purposeKey } from "./keys";

describe("per-purpose keys (HKDF)", () => {
  const env = { AUTH_SECRET: "a".repeat(48) };
  it("gives every purpose its own key, none equal to the root secret", () => {
    const purposes = ["session", "mfa-challenge", "password-reset", "linking", "merge", "storage-download"] as const;
    const keys = purposes.map((p) => purposeKey(p, env).toString("hex"));
    expect(new Set(keys).size).toBe(purposes.length);
    for (const k of keys) expect(k).not.toBe(Buffer.from(env.AUTH_SECRET).toString("hex"));
  });
  it("download links use STORAGE_SIGNING_KEY when set, so it rotates on its own", () => {
    const own = purposeKey("storage-download", { ...env, STORAGE_SIGNING_KEY: "b".repeat(48) });
    expect(own.equals(purposeKey("storage-download", env))).toBe(false);
    expect(purposeKey("session", { ...env, STORAGE_SIGNING_KEY: "b".repeat(48) }).equals(purposeKey("session", env))).toBe(true);
  });
  it("refuses without a root secret", () => {
    expect(() => purposeKey("session", {})).toThrow(/AUTH_SECRET/);
  });
});

describe("versioned signing keys (security wave 2)", () => {
  const base = { AUTH_SECRET: "a".repeat(48), SIGNING_KEY_1: "b".repeat(48), SIGNING_KEY_2: "c".repeat(48) };
  it("version 0 is today's key, so tokens made before versioning still verify", async () => {
    const { currentSigningKey } = await import("./keys");
    expect(currentSigningKey("session", base).key.equals(purposeKey("session", base))).toBe(true);
  });
  it("accepts the previous version only inside its window, and never signs with it", async () => {
    const { acceptedSigningKeys, currentSigningKey } = await import("./keys");
    const env = { ...base, SIGNING_KEY_VERSION: "2", SIGNING_KEY_PREVIOUS_VERSION: "1", SIGNING_KEY_PREVIOUS_UNTIL: "2030-01-01T00:00:00Z" };
    expect(currentSigningKey("session", env).version).toBe(2);
    expect(acceptedSigningKeys("session", env, Date.parse("2029-12-31T00:00:00Z")).map((k) => k.version)).toEqual([2, 1]);
    expect(acceptedSigningKeys("session", env, Date.parse("2030-01-02T00:00:00Z")).map((k) => k.version)).toEqual([2]);
  });
  it("reads a token's version; an unversioned token is version 0", async () => {
    const { splitVersioned } = await import("./keys");
    expect(splitVersioned("abc.sig")).toEqual({ body: "abc", signature: "sig", version: 0 });
    expect(splitVersioned("abc.sig.k3")).toEqual({ body: "abc", signature: "sig", version: 3 });
    expect(splitVersioned("abc.sig.x3")).toBeNull();
  });
  it("refuses a current version whose root isn't configured", async () => {
    const { currentSigningKey } = await import("./keys");
    expect(() => currentSigningKey("session", { ...base, SIGNING_KEY_VERSION: "7" })).toThrow(/not configured/);
  });
});
