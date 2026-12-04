import { prisma } from "@/lib/db";
import { recordAuditEvent } from "./audit";
import { bucketKey, rateLimit } from "./rateLimit";

/**
 * Security wave 1: a temporary, growing lockout for every account type (the console's own 30-minute lock stays), and
 * a password-spray alert. Counted in the database (RateLimitBucket), so it holds across server instances.
 *
 *   lockout   wrong passwords for one email are counted over 24 hours; from the 5th, each failure blocks the email
 *             for 1, 2, 4, 8 … minutes (at most 60) from that failure. Keyed by email, not account, so an unknown
 *             email behaves exactly like a real one. A successful sign-in clears it.
 *   spray     wrong passwords for 20 different emails from one address range (IPv4 /24, IPv6 /48) within 15 minutes
 *             raise one audited alert (security.passwordSpray) for that range and window.
 */
export const LOCK_AFTER = 5;
export const SPRAY_ACCOUNTS = 20;
const DAY = 86_400_000;
const SPRAY_WINDOW = 15 * 60_000;

/** Minutes of lock after the `n`th failure (0 before the 5th). */
export function lockMinutes(n: number): number {
  return n < LOCK_AFTER ? 0 : Math.min(60, 2 ** (n - LOCK_AFTER));
}

/** The address range a client belongs to (for spray detection), or null when the address is unknown. */
export function addressRange(ip: string): string | null {
  if (!ip || ip === "unknown") return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.split(".").slice(0, 3).join(".") + ".0/24";
  if (ip.includes(":")) return ip.split(":").slice(0, 3).join(":") + "::/48";
  return null;
}

/** Milliseconds this email is still locked for (0 when it may try). */
export async function signInLockedFor(email: string, now = Date.now()): Promise<number> {
  const row = await prisma.rateLimitBucket.findUnique({ where: { key: bucketKey(`signin-fail:${email}`) }, select: { blockedUntil: true } });
  return row?.blockedUntil && row.blockedUntil.getTime() > now ? row.blockedUntil.getTime() - now : 0;
}

/** Counts a wrong password for this email (and its address range for spray detection); sets the lock from the 5th. */
export async function noteSignInFailure(email: string, ip: string, now = Date.now()): Promise<void> {
  const key = bucketKey(`signin-fail:${email}`);
  const windowStart = new Date(Math.floor(now / DAY) * DAY);
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "windowStart", "count", "expiresAt") VALUES (${key}, ${windowStart}, 1, ${new Date(windowStart.getTime() + 2 * DAY)})
    ON CONFLICT ("key") DO UPDATE SET "count" = "RateLimitBucket"."count" + 1, "expiresAt" = GREATEST("RateLimitBucket"."expiresAt", EXCLUDED."expiresAt")
    RETURNING "count"`;
  const minutes = lockMinutes(Number(row.count));
  if (minutes > 0) {
    const until = new Date(now + minutes * 60_000);
    await prisma.rateLimitBucket.update({ where: { key }, data: { blockedUntil: until, expiresAt: new Date(Math.max(until.getTime(), windowStart.getTime() + 2 * DAY)) } });
  }
  const range = addressRange(ip);
  if (!range) return;
  // A new email for this range in this window counts once toward the range's distinct-email tally.
  const first = await rateLimit(`spray-seen:${range}:${email}`, 1, SPRAY_WINDOW, now);
  if (!first.allowed) return;
  const tally = await rateLimit(`spray:${range}`, SPRAY_ACCOUNTS - 1, SPRAY_WINDOW, now);
  const seen = await prisma.rateLimitBucket.findUnique({ where: { key: bucketKey(`spray:${range}`) }, select: { count: true } });
  if (!tally.allowed && seen?.count === SPRAY_ACCOUNTS) await recordAuditEvent("security.passwordSpray", null, { range, accounts: SPRAY_ACCOUNTS, windowMinutes: SPRAY_WINDOW / 60_000 });
}

/** A successful sign-in clears the email's failures and lock. */
export async function clearSignInFailures(email: string): Promise<void> {
  await prisma.rateLimitBucket.deleteMany({ where: { key: bucketKey(`signin-fail:${email}`) } });
}
