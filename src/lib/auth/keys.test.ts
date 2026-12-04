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
