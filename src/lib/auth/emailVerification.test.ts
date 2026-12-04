import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmailVerificationToken, EMAIL_VERIFICATION_TTL_MS, readEmailVerificationToken } from "./emailVerification";

describe("email confirmation link", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("names its account, and nothing once tampered with or expired", () => {
    vi.stubEnv("AUTH_SECRET", "test-secret-for-email-verification-0123456789");
    const t = createEmailVerificationToken("user-1", 1_000);
    expect(readEmailVerificationToken(t, 2_000)).toBe("user-1");
    const [p, s] = t.split(".");
    const forged = `${Buffer.from(JSON.stringify({ u: "user-2", e: 9e15 })).toString("base64url")}.${s}`;
    expect(readEmailVerificationToken(forged, 2_000)).toBeNull();
    expect(readEmailVerificationToken(`${p}.${s.slice(0, -2)}xx`, 2_000)).toBeNull();
    expect(readEmailVerificationToken(t, 1_000 + EMAIL_VERIFICATION_TTL_MS + 1)).toBeNull();
  });
  it("is signed with its own derived key (another AUTH_SECRET can't read it)", () => {
    vi.stubEnv("AUTH_SECRET", "secret-one-for-email-verification-0123456789");
    const t = createEmailVerificationToken("user-1", 1_000);
    vi.stubEnv("AUTH_SECRET", "secret-two-for-email-verification-0123456789");
    expect(readEmailVerificationToken(t, 2_000)).toBeNull();
  });
});
