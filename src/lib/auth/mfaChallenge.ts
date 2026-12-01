import { createHmac, timingSafeEqual } from "crypto";

/**
 * RAG Phase 7b (OWASP ASVS V2.7/V2.8): between a correct password and the authenticator code, the browser holds only
 * this: a 5-minute, HMAC-signed (AUTH_SECRET, its own purpose) note of which account passed the password. It is not a
 * session and opens nothing; /api/scholar-auth/mfa turns it into one with a valid code.
 */
export const MFA_CHALLENGE_COOKIE = "aarogya_mfa_challenge";
export const MFA_CHALLENGE_TTL_MS = 5 * 60_000;

const sign = (payload: string) => {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not configured.");
  return createHmac("sha256", s).update(`mfa-challenge:${payload}`).digest("base64url");
};

export function mintMfaChallenge(userId: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, e: now + MFA_CHALLENGE_TTL_MS })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function readMfaChallenge(token: string | undefined, now = Date.now()): string | null {
  const [payload, sig] = (token ?? "").split(".");
  if (!payload || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: unknown; e?: unknown };
    return typeof p.u === "string" && typeof p.e === "number" && p.e > now ? p.u : null;
  } catch { return null; }
}
