import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth/session";
import { requireFacilityStaff } from "@/lib/auth/hospitalRbac";
import type { Permission } from "@/lib/auth/permissions";
import { NotFoundError } from "@/lib/auth/rbac";
import { requireFacilityKind } from "@/lib/providers/kind";
import { sessionActiveFacilityId, type ClinicContext } from "@/lib/clinic/context";

/**
 * Labs — every /api/lab route starts here (docs/LAB_DESIGN.md §1), as the clinic's do: the session's active place
 * (else the login's first lab), through requireFacilityStaff (a place the login has no standing in is a 404), and it
 * must be a LAB. The pathologist is a DOCTOR at the lab (registered, verified); only they verify and release.
 */
export type LabContext = ClinicContext;

export async function defaultLabFor(userId: string): Promise<string | null> {
  const m = await prisma.facilityMembership.findFirst({ where: { userId, status: "ACTIVE", facility: { kind: "LAB", status: "ACTIVE" } }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], select: { facilityId: true } });
  return m?.facilityId ?? null;
}

export async function requireLabStaff(permission: Permission): Promise<LabContext> {
  const s = await getSession();
  const active = await sessionActiveFacilityId();
  const lab = active && (await prisma.facility.findUnique({ where: { id: active }, select: { kind: true } }))?.kind === "LAB" ? active : s ? await defaultLabFor(s.userId) : null;
  const ctx = await requireFacilityStaff(permission, lab ?? undefined);
  await requireFacilityKind(ctx.facilityId, "LAB");
  if (!ctx.staff) throw new NotFoundError();
  return { ...ctx, staffId: ctx.staff.id };
}

/** Verification and release: a DOCTOR (the pathologist) at the lab. */
export async function requireLabPathologist(): Promise<LabContext> {
  const ctx = await requireLabStaff("lab:verify");
  if (ctx.session.role !== "DOCTOR") throw new NotFoundError();
  return ctx;
}
