import { prisma } from "@/lib/db";
import { BadRequestError, ForbiddenError, NotFoundError } from "./rbac";
import { recordAuditEvent } from "./audit";

/**
 * Security wave 2: an admin-assisted reset of a staff member's second factor (a lost phone and no recovery codes).
 *
 *   hospital  a HOSPITAL_ADMIN of the member's facility asks, with a reason; a second HOSPITAL_ADMIN of that facility
 *             (not the requester, not the member) approves, and the reset runs then. Either admin alone can do nothing.
 *   platform  the console's STAFF_MFA_RESET dangerous action: two platform people, or a single owner with passkey,
 *             code and the 1-hour wait (src/lib/platform/actions.ts).
 *
 * A reset removes the authenticator app, the app passkeys and the recovery codes, signs the member out everywhere, and
 * leaves no enrolment window: the next sign-in is the enrolment step. Platform staff are never reset this way.
 */
async function isFacilityAdmin(userId: string, facilityId: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, facilityMemberships: { where: { facilityId, status: "ACTIVE" }, select: { id: true } } } });
  return !!u && u.role === "HOSPITAL_ADMIN" && u.facilityMemberships.length > 0;
}

export async function requestMfaReset(admin: { userId: string; facilityId: string }, body: { userId?: unknown; reason?: unknown }) {
  if (!(await isFacilityAdmin(admin.userId, admin.facilityId))) throw new ForbiddenError("security:mfa:reset");
  const targetUserId = typeof body.userId === "string" ? body.userId : "";
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  if (reason.length < 10 || reason.length > 500) throw new BadRequestError("A reason of 10 to 500 characters is required.");
  if (targetUserId === admin.userId) throw new ForbiddenError("security:mfa:reset");
  const target = await prisma.user.findUnique({ where: { id: targetUserId }, select: { role: true, facilityMemberships: { where: { facilityId: admin.facilityId, status: "ACTIVE" }, select: { id: true } } } });
  if (!target || !target.facilityMemberships.length || target.role === "AAROGYA_ADMIN") throw new NotFoundError("No such staff member here.");
  const r = await prisma.mfaResetRequest.create({ data: { targetUserId, facilityId: admin.facilityId, requestedByUserId: admin.userId, via: "HOSPITAL_TWO_ADMIN", reason } });
  await recordAuditEvent("security.mfa.resetRequested", admin.userId, { requestId: r.id, targetUserId, facilityId: admin.facilityId });
  return { id: r.id, status: r.status };
}

export async function decideMfaReset(admin: { userId: string; facilityId: string }, id: string, decision: "approve" | "refuse") {
  const r = await prisma.mfaResetRequest.findUnique({ where: { id } });
  if (!r || r.facilityId !== admin.facilityId || r.status !== "PENDING") throw new NotFoundError("No such pending request.");
  if (!(await isFacilityAdmin(admin.userId, admin.facilityId))) throw new ForbiddenError("security:mfa:reset");
  if (admin.userId === r.requestedByUserId || admin.userId === r.targetUserId) throw new ForbiddenError("security:mfa:reset");
  if (decision === "refuse") {
    await prisma.mfaResetRequest.update({ where: { id }, data: { status: "REFUSED", approvedByUserId: admin.userId, decidedAt: new Date() } });
    await recordAuditEvent("security.mfa.resetRefused", admin.userId, { requestId: id, targetUserId: r.targetUserId });
    return { id, status: "REFUSED" as const };
  }
  const claimed = await prisma.mfaResetRequest.updateMany({ where: { id, status: "PENDING" }, data: { status: "EXECUTED", approvedByUserId: admin.userId, decidedAt: new Date() } });
  if (claimed.count !== 1) throw new NotFoundError("No such pending request.");
  await executeMfaReset(r.targetUserId, { via: "HOSPITAL_TWO_ADMIN", requestedBy: r.requestedByUserId, approvedBy: admin.userId, requestId: id });
  return { id, status: "EXECUTED" as const };
}

export const listMfaResets = (facilityId: string) =>
  prisma.mfaResetRequest.findMany({ where: { facilityId }, orderBy: { createdAt: "desc" }, take: 100, select: { id: true, targetUserId: true, requestedByUserId: true, approvedByUserId: true, reason: true, status: true, createdAt: true, decidedAt: true } });

/** The reset itself (both paths). */
export async function executeMfaReset(targetUserId: string, by: { via: "HOSPITAL_TWO_ADMIN" | "PLATFORM"; requestedBy: string; approvedBy: string; requestId?: string }) {
  const t = await prisma.user.findUnique({ where: { id: targetUserId }, select: { role: true } });
  if (!t || t.role === "AAROGYA_ADMIN") throw new NotFoundError("No such staff member.");
  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({ where: { id: targetUserId }, data: { mfaTotpSecret: null, mfaTotpKeyVersion: null, mfaTotpPending: null, mfaTotpPendingKeyVersion: null, mfaEnabledAt: null, mfaLastStep: null, mfaRequiredSince: new Date(0), tokenVersion: { increment: 1 } } }),
    prisma.platformPasskey.updateMany({ where: { userId: targetUserId, scope: "APP", revokedAt: null }, data: { revokedAt: now } }),
    prisma.mfaRecoveryCode.deleteMany({ where: { userId: targetUserId } }),
    prisma.userSession.updateMany({ where: { userId: targetUserId, revokedAt: null }, data: { revokedAt: now } }),
  ]);
  await recordAuditEvent("security.mfa.reset", by.approvedBy, { targetUserId, via: by.via, requestedBy: by.requestedBy, requestId: by.requestId ?? null });
}
