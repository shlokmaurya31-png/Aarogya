import { prisma } from "@/lib/db";
import { recordAuditEvent } from "./audit";
import { SESSION_IDLE_MS, sessionTokenHash } from "./session";
import { notifyCredentialChange } from "./credentialNotice";

/**
 * RAG Phase 7b (OWASP ASVS V3.3.4): a person sees their own live sessions (device, when signed in, last active, which
 * one is this one) and ends one, or every other, after entering their password again (the routes check it). Never
 * anyone else's; nothing secret in the list (no token, no hash, no address).
 */
export interface SessionView { id: string; device: string | null; signedInAt: string; lastActiveAt: string; current: boolean }

export async function listSessions(userId: string, currentSid: string | undefined, now = Date.now()): Promise<SessionView[]> {
  const current = currentSid ? sessionTokenHash(currentSid) : null;
  const rows = await prisma.userSession.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date(now) }, lastSeenAt: { gt: new Date(now - SESSION_IDLE_MS) } },
    select: { id: true, device: true, createdAt: true, lastSeenAt: true, tokenHash: true }, orderBy: { lastSeenAt: "desc" },
  });
  return rows.map((r) => ({ id: r.id, device: r.device, signedInAt: r.createdAt.toISOString(), lastActiveAt: r.lastSeenAt.toISOString(), current: r.tokenHash === current }));
}

/** Ends one of the person's own sessions (another person's id is "not found"). */
export async function endSession(userId: string, sessionId: string): Promise<boolean> {
  const r = await prisma.userSession.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  if (r.count) {
    await recordAuditEvent("security.session.revoked", userId, { sessionId, selfInitiated: true });
    await notifyCredentialChange(userId, "SESSION_ENDED");
  }
  return r.count > 0;
}

/** Ends every session but this one. */
export async function endOtherSessions(userId: string, currentSid: string): Promise<number> {
  const r = await prisma.userSession.updateMany({ where: { userId, revokedAt: null, NOT: { tokenHash: sessionTokenHash(currentSid) } }, data: { revokedAt: new Date() } });
  await recordAuditEvent("security.session.othersRevoked", userId, { count: r.count, selfInitiated: true });
  if (r.count) await notifyCredentialChange(userId, "SESSION_ENDED");
  return r.count;
}

/** Ended sessions (revoked, past 12 hours, or idle) are kept 30 days for the person's and support's view, then deleted. */
export const ENDED_SESSION_RETENTION_MS = 30 * 86_400_000;
export async function sweepEndedSessions(now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - ENDED_SESSION_RETENTION_MS);
  const r = await prisma.userSession.deleteMany({ where: { OR: [{ revokedAt: { lt: before } }, { expiresAt: { lt: before } }, { lastSeenAt: { lt: before } }] } });
  return r.count;
}
