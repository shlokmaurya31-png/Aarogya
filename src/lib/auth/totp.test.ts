import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, matchStep, stepAt } from "./totp";
import { mintMfaChallenge, readMfaChallenge, MFA_CHALLENGE_TTL_MS } from "./mfaChallenge";
import { credentialNoticeText } from "./credentialNotice";
import { deviceLabel, SESSION_IDLE_MS, SESSION_TTL_MS } from "./session";

process.env.AUTH_SECRET ??= "test-secret-for-unit-tests-only";

describe("OWASP ASVS V2.8: TOTP (RFC 6238 / RFC 4226)", () => {
  const rfcSecret = Buffer.from("12345678901234567890", "ascii");
  it("matches the RFC 4226 HOTP test values", () => {
    expect([0, 1, 2, 3, 9].map((c) => hotp(rfcSecret, c))).toEqual(["755224", "287082", "359152", "969429", "520489"]);
  });
  it("matches the RFC 6238 SHA-1 test values (6 digits)", () => {
    expect(hotp(rfcSecret, stepAt(59_000))).toBe("287082");
    expect(hotp(rfcSecret, stepAt(1_111_111_109_000))).toBe("081804");
    expect(hotp(rfcSecret, stepAt(1_234_567_890_000))).toBe("005924");
  });
  it("accepts the current step and one either side for drift, nothing further", () => {
    const now = 1_700_000_000_000;
    const s = stepAt(now);
    expect(matchStep(rfcSecret, hotp(rfcSecret, s), now)).toBe(s);
    expect(matchStep(rfcSecret, hotp(rfcSecret, s - 1), now)).toBe(s - 1);
    expect(matchStep(rfcSecret, hotp(rfcSecret, s + 1), now)).toBe(s + 1);
    expect(matchStep(rfcSecret, hotp(rfcSecret, s - 2), now)).toBeNull();
    expect(matchStep(rfcSecret, "12345", now)).toBeNull();
    expect(matchStep(rfcSecret, "abcdef", now)).toBeNull();
  });
  it("base32 round-trips a 160-bit secret", () => {
    const b = Buffer.from("0123456789abcdefghij");
    expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
  });
});

describe("the sign-in challenge between password and code", () => {
  it("names the account, expires in 5 minutes, and can't be forged or altered", () => {
    const now = Date.now();
    const t = mintMfaChallenge("user-1", now);
    expect(readMfaChallenge(t, now)).toBe("user-1");
    expect(readMfaChallenge(t, now + MFA_CHALLENGE_TTL_MS + 1)).toBeNull();
    const [p, sig] = t.split(".");
    const other = Buffer.from(JSON.stringify({ u: "user-2", e: now + 60_000 })).toString("base64url");
    expect(readMfaChallenge(`${other}.${sig}`, now)).toBeNull();
    // An altered signature (its first character changed: never to the same one, which made this flaky 1 time in 64).
    expect(readMfaChallenge(`${p}.${sig[0] === "x" ? "y" : "x"}${sig.slice(1)}`, now)).toBeNull();
    expect(readMfaChallenge(undefined, now)).toBeNull();
  });
});

describe("OWASP ASVS V3.3.2 and V2.2.3", () => {
  it("sessions: 12 hours absolute, 30 minutes idle", () => {
    expect(SESSION_TTL_MS).toBe(12 * 3600_000);
    expect(SESSION_IDLE_MS).toBe(30 * 60_000);
  });
  it("a device label says browser and system, nothing more", () => {
    expect(deviceLabel("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36")).toBe("Chrome on Android");
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("Safari on iPhone or iPad");
    expect(deviceLabel(null)).toBeNull();
  });
  it("a change notice names the change and what to do, and carries no secret", () => {
    for (const c of ["PASSWORD_CHANGED", "PASSWORD_RESET", "MFA_ENABLED", "MFA_DISABLED", "SESSION_ENDED"] as const) {
      const { subject, text } = credentialNoticeText(c, new Date("2026-12-02T10:00:00Z"));
      expect(subject).toMatch(/sign in/);
      expect(text).toMatch(/2026-12-02 10:00 UTC/);
      expect(text).toMatch(/If it wasn't, reset your password/);
      expect(text).not.toMatch(/token|secret|otpauth|http/i);
    }
  });
});
