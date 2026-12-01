import { prisma } from "@/lib/db";
import { recordAuditEvent } from "@/lib/auth/audit";

/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §2): a console account locks for 30 minutes after 5 failed
 * sign-ins in 30 minutes (the sign-in route's own limit allows 5 per address per 15 minutes, so 10 was never reached); a successful sign-in clears the count. Audited (platform.console.*), never events.
 */
const FAILS = 5, WINDOW_MS = 30 * 60_000, LOCK_MS = 30 * 60_000;

export async function recordConsoleSignInFailure(m: { id: string; failedSignIns: number; failedWindowAt: Date | null }, userId: string, now = new Date()) {
  const fresh = !m.failedWindowAt || now.getTime() - m.failedWindowAt.getTime() > WINDOW_MS;
  const fails = fresh ? 1 : m.failedSignIns + 1;
  const lock = fails >= FAILS;
  await prisma.platformMember.update({ where: { id: m.id }, data: { failedSignIns: lock ? 0 : fails, failedWindowAt: lock ? null : fresh ? now : m.failedWindowAt, ...(lock ? { lockedUntil: new Date(now.getTime() + LOCK_MS) } : {}) } });
  await recordAuditEvent(lock ? "platform.console.locked" : "platform.console.signInFailed", userId, { failures: fails });
}

export async function clearConsoleSignInFailures(memberId: string) {
  await prisma.platformMember.update({ where: { id: memberId }, data: { failedSignIns: 0, failedWindowAt: null } });
}
