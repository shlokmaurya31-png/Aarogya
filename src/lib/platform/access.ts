import type { PlatformRole } from "@prisma/client";
import { headers } from "next/headers";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth/session";

/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §1–2): who may use it, and from where.
 *
 *   - only on ADMIN_HOST (unset: the console is off everywhere);
 *   - only an AAROGYA_ADMIN account with a live PlatformMember row (a hospital or patient account never has one);
 *   - only with an authenticator app on (MFA is mandatory; without it the account may only enrol);
 *   - the session's own limits apply (12 hours, 30 minutes idle, revocable: src/lib/auth/session.ts).
 *
 * What each role may do is `may()`; every mutating route checks it on the server.
 */
export type ConsoleCapability = "VIEW" | "SUPPORT" | "CHANGE" | "APPROVE" | "MANAGE_OWNERS";
const CAN: Record<PlatformRole, ConsoleCapability[]> = {
  PLATFORM_OWNER: ["VIEW", "SUPPORT", "CHANGE", "APPROVE", "MANAGE_OWNERS"],
  PLATFORM_ADMIN: ["VIEW", "SUPPORT", "CHANGE", "APPROVE"],
  PLATFORM_SUPPORT: ["VIEW", "SUPPORT"],
  PLATFORM_VIEWER: ["VIEW"],
};
export const may = (role: PlatformRole, cap: ConsoleCapability) => CAN[role].includes(cap);
export const CONSOLE_CAPABILITIES = CAN;

export interface ConsoleActor { userId: string; role: PlatformRole; memberId: string; email: string; displayName: string }

export class ConsoleError extends Error {
  constructor(readonly status: 401 | 403 | 404 | 400 | 409 | 423 | 429, readonly code: string, message?: string) { super(message ?? code); }
}

export { isConsoleHost } from "./host";
import { isConsoleHost } from "./host";

/** The signed-in console member, or a ConsoleError. `cap`: what the request needs (default: to view). */
export async function requireConsole(cap: ConsoleCapability = "VIEW", opts: { allowWithoutMfa?: boolean } = {}): Promise<ConsoleActor> {
  const h = await headers();
  if (!isConsoleHost(h.get("host"))) throw new ConsoleError(404, "NOT_FOUND");
  const session = await getSession();
  if (!session) throw new ConsoleError(401, "SIGN_IN");
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true, role: true, tokenVersion: true, email: true, displayName: true, mfaEnabledAt: true, platformMember: { select: { id: true, role: true, removedAt: true, lockedUntil: true } } },
  });
  if (!user || (session.ver ?? 0) !== user.tokenVersion) throw new ConsoleError(401, "SIGN_IN");
  const m = user.platformMember;
  if (user.role !== "AAROGYA_ADMIN" || !m || m.removedAt) throw new ConsoleError(403, "NOT_A_CONSOLE_MEMBER");
  if (m.lockedUntil && m.lockedUntil > new Date()) throw new ConsoleError(423, "LOCKED");
  if (!user.mfaEnabledAt && !opts.allowWithoutMfa) throw new ConsoleError(403, "MFA_REQUIRED", "Turn on your authenticator app to use the console.");
  if (!may(m.role, cap)) throw new ConsoleError(403, "ROLE", "Your console role can't do this.");
  return { userId: user.id, role: m.role, memberId: m.id, email: user.email, displayName: user.displayName };
}

/** The console members who may approve a dangerous action, other than `exceptUserId`. */
export async function otherApprovers(exceptUserId: string): Promise<{ userId: string; email: string }[]> {
  const rows = await prisma.platformMember.findMany({
    where: { removedAt: null, role: { in: ["PLATFORM_OWNER", "PLATFORM_ADMIN"] }, userId: { not: exceptUserId }, user: { mfaEnabledAt: { not: null } } },
    select: { userId: true, user: { select: { email: true } } },
  });
  return rows.map((r) => ({ userId: r.userId, email: r.user.email }));
}

/** Everyone with console access (for notices). */
export async function consoleMembers(): Promise<{ userId: string; email: string; role: PlatformRole }[]> {
  const rows = await prisma.platformMember.findMany({ where: { removedAt: null }, select: { userId: true, role: true, user: { select: { email: true } } } });
  return rows.map((r) => ({ userId: r.userId, email: r.user.email, role: r.role }));
}
