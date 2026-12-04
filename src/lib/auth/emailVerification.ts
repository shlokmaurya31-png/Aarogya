import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/email/send";
import { appBaseUrl } from "./passwordReset";

/**
 * Security wave 1: self-registration answers the same whatever the email or the details match (no "already exists",
 * no "we found your record"). A new account is pending until its owner opens the link sent to that address; only
 * then is there a session, and only then does the app show what was found (record linking). An address that already
 * has an account gets a note instead, and nothing is created.
 *
 * The link's token: { u: userId, e: expiry } signed with a key derived for this purpose only; good for 24 hours and
 * only while the account is still pending (so it works once).
 */
export const EMAIL_VERIFICATION_TTL_MS = 24 * 3_600_000;
export const NEUTRAL_REGISTRATION = { ok: true, status: "CHECK_EMAIL", message: "Check your email: we've sent a link to finish setting up your account." } as const;

function key(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not configured.");
  return Buffer.from(hkdfSync("sha256", secret, "aarogya", "email-verification-v1", 32));
}
const sign = (payload: string) => createHmac("sha256", key()).update(payload).digest("base64url");

export function createEmailVerificationToken(userId: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ u: userId, e: now + EMAIL_VERIFICATION_TTL_MS })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** The user id the token names, if it is genuine and unexpired (the caller checks the account is still pending). */
export function readEmailVerificationToken(token: string, now = Date.now()): string | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const a = Buffer.from(sig), b = Buffer.from(sign(payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { u?: string; e?: number };
    return typeof p.u === "string" && typeof p.e === "number" && p.e > now ? p.u : null;
  } catch {
    return null;
  }
}

/** A self-registered account waits for its owner's email confirmation before any sign-in. */
export async function markEmailVerificationPending(userId: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { emailVerificationPending: true } });
}

/** The link to the new address: opening it confirms the email and signs the person in. */
export async function sendVerificationEmail(userId: string, email: string): Promise<void> {
  const link = `${appBaseUrl()}/api/auth/verify-email?token=${encodeURIComponent(createEmailVerificationToken(userId))}`;
  await sendEmail({ to: email, subject: "Finish setting up your Aarogya account", text: `Open this link to confirm your email and finish setting up your Aarogya account (it works for 24 hours):\n\n${link}\n\nIf you didn't create an account, ignore this email: nothing happens without it.` });
}

/** The note to an address that already has an account: no account is created, nothing about it is revealed to the requester. */
export async function sendAccountExistsEmail(email: string): Promise<void> {
  await sendEmail({ to: email, subject: "Someone tried to create an Aarogya account with your email", text: `Someone tried to create an Aarogya account with this email, which already has one. If it was you, sign in, or reset your password from the sign-in page ("Forgot password"). If it wasn't, you don't need to do anything.` });
}

/** Opens a verification link: the pending account becomes usable (once). */
export async function confirmEmailVerification(token: string): Promise<{ id: string; role: import("@prisma/client").Role } | null> {
  const userId = readEmailVerificationToken(token);
  if (!userId) return null;
  const r = await prisma.user.updateMany({ where: { id: userId, emailVerificationPending: true }, data: { emailVerificationPending: false } });
  if (r.count !== 1) return null;
  return prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, role: true } });
}
