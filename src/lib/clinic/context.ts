import { prisma } from "@/lib/db";
import { getSession, sessionTokenHash } from "@/lib/auth/session";
import { requireFacilityStaff, type FacilityContext } from "@/lib/auth/hospitalRbac";
import type { Permission } from "@/lib/auth/permissions";
import { NotFoundError } from "@/lib/auth/rbac";
import { requireFacilityKind } from "@/lib/providers/kind";

/**
 * Clinic first — every /api/clinic route starts here (docs/PROVIDER_MODEL_DESIGN.md §4).
 *
 * The facility is the session's ACTIVE facility (chosen with the switcher), else the staff member's home facility.
 * It goes through requireFacilityStaff as a requested facility, so the tenant context refuses one the login has no
 * standing in (a 404), exactly as for every Hospital OS route. Then it must be a CLINIC: a clinic route on a hospital
 * or a lab is "not found".
 */
export interface ClinicContext extends FacilityContext {
  staffId: string;
}

export async function sessionActiveFacilityId(): Promise<string | null> {
  const s = await getSession();
  if (!s?.sid) return null;
  const row = await prisma.userSession.findUnique({ where: { tokenHash: sessionTokenHash(s.sid) }, select: { activeFacilityId: true } });
  return row?.activeFacilityId ?? null;
}

/** The login's first ACTIVE clinic membership: the default when the session hasn't chosen a place yet. */
export async function defaultClinicFor(userId: string): Promise<string | null> {
  const m = await prisma.facilityMembership.findFirst({ where: { userId, status: "ACTIVE", facility: { kind: "CLINIC", status: "ACTIVE" } }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], select: { facilityId: true } });
  return m?.facilityId ?? null;
}

export async function requireClinicStaff(permission: Permission): Promise<ClinicContext> {
  const s = await getSession();
  const active = (await sessionActiveFacilityId()) ?? (s ? await defaultClinicFor(s.userId) : null);
  const ctx = await requireFacilityStaff(permission, active ?? undefined);
  await requireFacilityKind(ctx.facilityId, "CLINIC");
  if (!ctx.staff) throw new NotFoundError();
  return { ...ctx, staffId: ctx.staff.id };
}

/** A doctor's clinic action (the consultation, prescriptions, record requests): the DOCTOR role, at a clinic. */
export async function requireClinicDoctor(): Promise<ClinicContext> {
  const ctx = await requireClinicStaff("clinic:manage");
  if (ctx.session.role !== "DOCTOR") throw new NotFoundError();
  return ctx;
}
