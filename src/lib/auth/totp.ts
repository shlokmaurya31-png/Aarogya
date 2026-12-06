import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { openMfaSecret, sealMfaSecret } from "./mfaKeys";
import { prisma } from "@/lib/db";
import { recordAuditEvent } from "./audit";
import { fieldAad } from "@/lib/crypto/field";
/** Security wave 2: the authenticator secret is bound to its account (pending and live share one logical field). */
export const totpAad = (userId: string) => fieldAad("User", "mfaTotp", userId);
import { notifyCredentialChange } from "./credentialNotice";

/**
 * RAG Phase 7b (OWASP ASVS V2.7/V2.8, level 2) — an authenticator app as a second sign-in factor: TOTP (RFC 6238),
 * HMAC-SHA1, 6 digits, 30-second steps, one step of clock drift either way.
 *
 *   V2.8.1  a code lives for one step (±1 for drift)
 *   V2.8.3  the shared secret: 160 random bits (CSPRNG), encrypted at rest with AES-256-GCM under a key derived from
 *           MFA_ENCRYPTION_KEY_<version> (RAG Phase 8b, src/lib/auth/mfaKeys.ts; the row stores the version), no longer
 *           derived from AUTH_SECRET; returned once, at enrolment
 *   V2.8.4  a code is accepted once: the last step used is kept, and an equal or earlier step is refused
 *   V2.8.5  a reused or wrong code is logged (audit, no code)
 *   V2.8.6  the person can remove the factor, after entering their password and a current code
 *   V2.2.1  attempts are rate-limited by the caller (5 per 15 minutes per account)
 *
 * Login asks for the code after the password (src/app/api/scholar-auth/login, .../mfa). The step-up abstraction
 * (authorize/sessionControl.ts getMfaProvider) is unchanged: step-up still uses sign-in recency, as it says.
 */
const STEP = 30;
const DIGITS = 6;
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of clean) { value = (value << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}

/** RFC 4226 HOTP for one counter. */
export function hotp(secret: Buffer, counter: number): string {
  const c = Buffer.alloc(8);
  c.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", secret).update(c).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** DIGITS).padStart(DIGITS, "0");
}
export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP);

/** The step a code matches (now, or one step either side), or null. Constant-time compare. */
export function matchStep(secret: Buffer, code: string, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const s = stepAt(now);
  let found: number | null = null;
  for (const step of [s - 1, s, s + 1]) {
    const a = Buffer.from(hotp(secret, step)), b = Buffer.from(code);
    if (timingSafeEqual(a, b) && found === null) found = step;
  }
  return found;
}

/** Start enrolment: a new secret, kept pending until a code from the app confirms it. Returned once. */
export async function beginTotpEnrolment(userId: string): Promise<{ secret: string; otpauthUri: string }> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, mfaEnabledAt: true } });
  if (user.mfaEnabledAt) throw new TotpError("ALREADY_ENABLED");
  const raw = randomBytes(20);
  const sealed = sealMfaSecret(raw, process.env, totpAad(userId));
  await prisma.user.update({ where: { id: userId }, data: { mfaTotpPending: sealed.sealed, mfaTotpPendingKeyVersion: sealed.version } });
  const secret = base32Encode(raw);
  return { secret, otpauthUri: `otpauth://totp/Aarogya:${encodeURIComponent(user.email)}?secret=${secret}&issuer=Aarogya&algorithm=SHA1&digits=6&period=30` };
}

/** Finish enrolment with a code from the app. */
export async function confirmTotpEnrolment(userId: string, code: string): Promise<void> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaTotpPending: true, mfaTotpPendingKeyVersion: true, mfaEnabledAt: true } });
  if (user.mfaEnabledAt) throw new TotpError("ALREADY_ENABLED");
  if (!user.mfaTotpPending) throw new TotpError("NO_PENDING");
  const step = matchStep(openMfaSecret(user.mfaTotpPending, user.mfaTotpPendingKeyVersion, process.env, totpAad(userId)), code);
  if (step === null) { await recordAuditEvent("security.mfa.failed", userId, { during: "enrolment" }); throw new TotpError("INVALID_CODE"); }
  await prisma.user.update({ where: { id: userId }, data: { mfaTotpSecret: user.mfaTotpPending, mfaTotpKeyVersion: user.mfaTotpPendingKeyVersion, mfaTotpPending: null, mfaTotpPendingKeyVersion: null, mfaEnabledAt: new Date(), mfaLastStep: step } });
  await recordAuditEvent("security.mfa.enabled", userId, { factor: "TOTP" });
  await notifyCredentialChange(userId, "MFA_ENABLED");
}

/** Check a sign-in code: once per step (a replay, or an earlier step, is refused). */
export async function verifyTotp(userId: string, code: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { mfaTotpSecret: true, mfaTotpKeyVersion: true, mfaEnabledAt: true, mfaLastStep: true } });
  if (!user?.mfaEnabledAt || !user.mfaTotpSecret) return false;
  // Security wave 2: a secret that won't open for this account (e.g. copied from another row) is a wrong code, never a crash.
  let secret: Buffer | null = null;
  try { secret = openMfaSecret(user.mfaTotpSecret, user.mfaTotpKeyVersion, process.env, totpAad(userId)); } catch { secret = null; }
  const step = secret ? matchStep(secret, code) : null;
  if (step === null || (user.mfaLastStep !== null && step <= user.mfaLastStep)) {
    await recordAuditEvent("security.mfa.failed", userId, { during: "sign-in", replay: step !== null });
    return false;
  }
  // Compare-and-set, so two requests with one code can't both pass.
  const r = await prisma.user.updateMany({ where: { id: userId, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }] }, data: { mfaLastStep: step } });
  return r.count === 1;
}

/** Remove the factor (the caller has checked the password); a current code is required too. */
export async function disableTotp(userId: string, code: string): Promise<void> {
  if (!(await verifyTotp(userId, code))) throw new TotpError("INVALID_CODE");
  await prisma.user.update({ where: { id: userId }, data: { mfaTotpSecret: null, mfaTotpKeyVersion: null, mfaTotpPending: null, mfaTotpPendingKeyVersion: null, mfaEnabledAt: null, mfaLastStep: null } });
  await recordAuditEvent("security.mfa.disabled", userId, { factor: "TOTP" });
  await notifyCredentialChange(userId, "MFA_DISABLED");
}

export class TotpError extends Error {
  constructor(readonly code: "ALREADY_ENABLED" | "NO_PENDING" | "INVALID_CODE") { super(code); }
}
