import type { PrismaClient } from "@prisma/client";

/**
 * Decision 3a (RAG Phase 8a): demo accounts stay local.
 *
 *   - the seed (prisma/seed.ts), which creates demo users with well-known passwords and the demo console owner, runs
 *     only when DATABASE_URL and DIRECT_URL both point at this machine; staging:seed and any non-local seed refuse
 *   - the console shows a red alert while any demo account exists (an email at a *demo.aarogya domain)
 *   - staging:check fails if any platform account exists that platform:bootstrap-owner didn't create
 */
export const DEMO_EMAIL = /@([a-z0-9-]+-)?demo\.aarogya$/i;
const LOCAL = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalDatabaseUrl(url: string | undefined): boolean {
  if (!url) return false;
  try { return LOCAL.has(new URL(url).hostname); } catch { return false; }
}

/** Null when demo data may be seeded here; otherwise why not. */
export function demoSeedRefusal(env: Record<string, string | undefined> = process.env): string | null {
  if (!isLocalDatabaseUrl(env.DATABASE_URL) || !isLocalDatabaseUrl(env.DIRECT_URL)) {
    return "Refusing to seed: demo accounts (well-known passwords) and the demo console owner are created only when DATABASE_URL and DIRECT_URL both point at this machine (localhost).";
  }
  return null;
}

/** The demo accounts present (the console's alert shows only the count; staging:check names a few). */
export async function demoAccounts(db: Pick<PrismaClient, "user">): Promise<{ count: number; examples: string[] }> {
  const where = { OR: [{ email: { endsWith: "@demo.aarogya", mode: "insensitive" as const } }, { email: { endsWith: "-demo.aarogya", mode: "insensitive" as const } }] };
  const [count, rows] = await Promise.all([db.user.count({ where }), db.user.findMany({ where, select: { email: true }, take: 3, orderBy: { email: "asc" } })]);
  return { count, examples: rows.map((r) => r.email) };
}

/** The audit action the bootstrap CLI writes for every account it creates. */
export const CLI_ACCOUNT_ACTION = "account.createdByCli";

/** Platform accounts (AAROGYA_ADMIN) that platform:bootstrap-owner did not create: staging must have none. */
export async function platformAccountsNotFromCli(db: Pick<PrismaClient, "user" | "platformAuditLog">): Promise<string[]> {
  const users = await db.user.findMany({ where: { role: "AAROGYA_ADMIN" }, select: { id: true, email: true } });
  if (!users.length) return [];
  const made = new Set((await db.platformAuditLog.findMany({ where: { action: CLI_ACCOUNT_ACTION, targetId: { in: users.map((u) => u.id) } }, select: { targetId: true } })).map((r) => r.targetId));
  return users.filter((u) => !made.has(u.id)).map((u) => u.email);
}
