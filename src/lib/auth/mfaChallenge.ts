import { createHmac, timingSafeEqual } from "crypto";

/**
 * RAG Phase 7b (OWASP ASVS V2.7/V2.8): between a correct password and the authenticator code, the browser holds only
 * this: a 5-minute, HMAC-signed (AUTH_SECRET, its own purpose) note of which account passed the password. It is not a
 * session and opens nothing; /api/scholar-auth/mfa turns it into one with a valid code.
 */
export const MFA_CHALLENGE_COOKIE = "aarogya_mfa_challenge";
export const MFA_CHALLENGE_TTL_MS = 5 * 60_000;

/**
 * Decision 2a: the enrolment challenge. A role that must have an authenticator, past its 14-day window, gets no session
 * at sign-in: only this 15-minute note, which opens nothing but /api/scholar-auth/enrol (set the app up, then sign in).
 */
export const MFA_ENROL_COOKIE = "aarogya_mfa_enrol";
export const MFA_ENROL_TTL_MS = 15 * 60_000;
type Purpose = "mfa-challenge" | "mfa-enrol";

const sign = (payload: string, purpose: Purpose = "mfa-challenge") => {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not configured.");
  return createHmac("sha256", s).update(`${purpose}:${payload}`).digest("base64url");
};

export function mintMfaChallenge(userId: string, now = Date.now(), purpose: Purpose = "mfa-challenge"): string {
  const ttl = purpose === "mfa-enrol" ? MFA_ENROL_TTL_MS : MFA_CHALLENGE_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ u: userId, e: now + ttl })).toString("base64url");
  return `${payload}.${sign(payload, purpose)}`;
}

export function readMfaChallenge(token: string | undefined, now = Date.now(), purpose: Purpose = "mfa-challenge"): string | null {
  const [payload, sig] = (token ?? "").split(".");
  if (!payload || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(payload, purpose));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: unknown; e?: unknown };
    return typeof p.u === "string" && typeof p.e === "number" && p.e > now ? p.u : null;
  } catch { return null; }
}
