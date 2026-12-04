import { prisma } from "@/lib/db";

/** Security wave 1: a facility's record-access log for its admins (who, role, patient, surface, purpose, when), its access alerts and platform break-glass. */
export async function facilityRecordAccess(facilityId: string, opts: { patientId?: string; before?: string; limit?: number } = {}) {
  const take = Math.min(Math.max(opts.limit ?? 100, 1), 200);
  const before = opts.before ? new Date(opts.before) : undefined;
  const rows = await prisma.recordAccessLog.findMany({
    where: { facilityId, ...(opts.patientId ? { patientId: opts.patientId } : {}), ...(before && !Number.isNaN(before.getTime()) ? { at: { lt: before } } : {}) },
    orderBy: [{ at: "desc" }, { id: "desc" }], take,
  });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorUserId))] } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
  const alerts = await prisma.auditEvent.findMany({ where: { type: "security.accessAlert", facilityId }, orderBy: { createdAt: "desc" }, take: 50, select: { createdAt: true, userId: true, patientId: true, detail: true } });
  const breakGlass = await prisma.platformBreakGlass.findMany({ where: { facilityId }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, patientId: true, reason: true, status: true, mode: true, createdAt: true, activatesAt: true, expiresAt: true } });
  return {
    reads: rows.map((r) => ({ at: r.at.toISOString(), staff: users.get(r.actorUserId) ?? "Unknown", role: r.actorRole, patientId: r.patientId, surface: r.surface, purpose: r.purpose })),
    next: rows.length === take ? rows[rows.length - 1].at.toISOString() : null,
    alerts: alerts.map((a) => ({ at: a.createdAt.toISOString(), staffUserId: a.userId, patientId: a.patientId, kind: (a.detail as { kind?: string } | null)?.kind ?? null })),
    platformBreakGlass: breakGlass.map((b) => ({ ...b, createdAt: b.createdAt.toISOString(), activatesAt: b.activatesAt?.toISOString() ?? null, expiresAt: b.expiresAt?.toISOString() ?? null })),
  };
}
