import type { Role } from "@prisma/client";
import { prisma } from "@/lib/db";

/**
 * Clinic first: where a facility user lands after sign-in, by the kinds of facility they actually work at. Anyone at a
 * hospital keeps the Hospital OS home unchanged; someone who works only at clinics lands on the clinic's Today (or its
 * set-up, for a verified doctor with no clinic yet), and only at labs or collection centres on the lab. UX routing only,
 * like resolveLoginDestination: every destination re-checks access on its own. Null means "use the role's default".
 */
const FACILITY_ROLES: Role[] = ["DOCTOR", "NURSE", "LAB_TECHNICIAN", "RADIOLOGY_TECH", "PHARMACIST", "BILLING_STAFF", "FRONT_DESK", "HOSPITAL_ADMIN"];

export async function appHomeFor(userId: string, role: Role): Promise<string | null> {
  if (!FACILITY_ROLES.includes(role)) return null;
  const kinds = new Set((await prisma.facilityMembership.findMany({ where: { userId, status: "ACTIVE", facility: { status: "ACTIVE" } }, select: { facility: { select: { kind: true } } } })).map((m) => m.facility.kind));
  if (kinds.has("HOSPITAL")) return null;
  if (kinds.has("CLINIC")) return "/clinic";
  if (kinds.has("LAB")) return "/lab";
  if (kinds.has("COLLECTION_CENTRE")) return "/lab/centre";
  if (role === "DOCTOR" && (await prisma.doctorProfile.findUnique({ where: { userId }, select: { verificationStatus: true } }))?.verificationStatus === "VERIFIED") return "/clinic";
  return null;
}
