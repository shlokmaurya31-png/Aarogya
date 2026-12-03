import { prisma } from "@/lib/db";
import { clientIp } from "@/lib/auth/rateLimit";
import { logError } from "@/lib/safeLog";

/**
 * RAG Phase 8b, decision 2b: every failed password sign-in, recorded (FailedSignIn), shown on the console's Security
 * screen, and alerted on per account and per address (docs/MONITORING.md).
 *
 * Recorded: the surface, a reason category, the account if one matched, the client address, the user agent (first 256
 * characters) and the time. NEVER the attempted password or any part of it, and not the email typed when no account
 * matched. Recording never blocks or changes a sign-in's answer: a failure to write is logged by kind only.
 */
export type SignInSurface = "APP" | "CONSOLE" | "WARD";
export type SignInFailure = "UNKNOWN_ACCOUNT" | "WRONG_PASSWORD" | "ACCOUNT_LOCKED" | "RATE_LIMITED";

/** Alert lines: in any 15 minutes. */
export const ALERT_WINDOW_MS = 15 * 60_000;
export const ACCOUNT_ALERT_AT = 5;
export const IP_ALERT_AT = 20;
export const RETENTION_DAYS = 90;

export async function recordFailedSignIn(headers: Headers, f: { surface: SignInSurface; reason: SignInFailure; userId?: string | null }): Promise<void> {
  try {
    await prisma.failedSignIn.create({
      data: { surface: f.surface, reason: f.reason, userId: f.userId ?? null, ip: clientIp(headers).slice(0, 64), userAgent: headers.get("user-agent")?.slice(0, 256) ?? null },
    });
  } catch (err) {
    logError("auth.failedSignIn", err);
  }
}

/** The console's view: the last 24 hours by surface and reason, the accounts and addresses over their alert lines. */
export async function failedSignInSummary(now = new Date()) {
  const day = new Date(now.getTime() - 86_400_000);
  const win = new Date(now.getTime() - ALERT_WINDOW_MS);
  const [bySurface, byReason, accounts, ips, recent] = await Promise.all([
    prisma.failedSignIn.groupBy({ by: ["surface"], where: { at: { gte: day } }, _count: { _all: true } }),
    prisma.failedSignIn.groupBy({ by: ["reason"], where: { at: { gte: day } }, _count: { _all: true } }),
    prisma.failedSignIn.groupBy({ by: ["userId"], where: { at: { gte: win }, userId: { not: null } }, _count: { _all: true }, having: { userId: { _count: { gte: ACCOUNT_ALERT_AT } } } }),
    prisma.failedSignIn.groupBy({ by: ["ip"], where: { at: { gte: win } }, _count: { _all: true }, having: { ip: { _count: { gte: IP_ALERT_AT } } } }),
    prisma.failedSignIn.findMany({ where: { at: { gte: day } }, orderBy: { at: "desc" }, take: 100, select: { at: true, surface: true, reason: true, userId: true, ip: true, userAgent: true } }),
  ]);
  // Account labels: staff and platform accounts by email; a patient only by account id and role (no identity next to
  // anything that isn't account status).
  const ids = [...new Set([...accounts.map((a) => a.userId!), ...recent.map((r) => r.userId).filter((x): x is string => !!x)])];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, role: true } }) : [];
  const label = new Map(users.map((u) => [u.id, u.role === "PATIENT" || u.role === "STUDENT" ? `${u.role.toLowerCase()} account ${u.id}` : `${u.email} (${u.role})`]));
  const name = (id: string | null) => (id ? label.get(id) ?? `account ${id}` : "no matching account");
  return {
    last24h: { bySurface: Object.fromEntries(bySurface.map((x) => [x.surface, x._count._all])), byReason: Object.fromEntries(byReason.map((x) => [x.reason, x._count._all])) },
    alerts: [
      ...accounts.map((a) => ({ kind: "ACCOUNT" as const, who: name(a.userId), count: a._count._all })),
      ...ips.map((a) => ({ kind: "ADDRESS" as const, who: a.ip, count: a._count._all })),
    ],
    thresholds: { windowMinutes: ALERT_WINDOW_MS / 60_000, perAccount: ACCOUNT_ALERT_AT, perAddress: IP_ALERT_AT },
    recent: recent.map((r) => ({ at: r.at, surface: r.surface, reason: r.reason, account: name(r.userId), ip: r.ip, userAgent: r.userAgent })),
  };
}

/** The tick: rows older than the retention period. */
export async function purgeFailedSignIns(now = new Date()): Promise<number> {
  return (await prisma.failedSignIn.deleteMany({ where: { at: { lt: new Date(now.getTime() - RETENTION_DAYS * 86_400_000) } } })).count;
}
