import type { Role } from "@prisma/client";

/**
 * Decision 2a (after RAG Phase 7b): who must have an authenticator app.
 *
 *   required   every platform staff account (AAROGYA_ADMIN), and HOSPITAL_ADMIN, MEDICAL_SUPERINTENDENT, QUALITY_LEAD,
 *              DOCTOR and PHARMACIST: 14 days from their first sign-in after this change to enrol; after that, sign-in
 *              gives no session, only an enrolment step (set the app up, then sign in)
 *   at once    AAROGYA_ADMIN and HOSPITAL_ADMIN have no 14 days: without an authenticator, even the first sign-in
 *              gives only the enrolment step (security wave 1)
 *   offered    everyone else (nurses, other staff, patients, students): never required
 */
export const MFA_REQUIRED_ROLES: ReadonlySet<Role> = new Set<Role>(["AAROGYA_ADMIN", "HOSPITAL_ADMIN", "MEDICAL_SUPERINTENDENT", "QUALITY_LEAD", "DOCTOR", "PHARMACIST"]);
export const MFA_ENROLMENT_WINDOW_MS = 14 * 86_400_000;
/** Roles that must enrol before their first session (no enrolment window). */
export const MFA_NO_GRACE_ROLES: ReadonlySet<Role> = new Set<Role>(["AAROGYA_ADMIN", "HOSPITAL_ADMIN"]);

export type MfaRequirement =
  | { kind: "OFFERED" }
  | { kind: "ENROLLED" }
  | { kind: "GRACE"; dueBy: Date }
  | { kind: "ENROL_NOW" };

export function mfaRequirement(u: { role: Role; mfaEnabledAt: Date | null; mfaRequiredSince: Date | null }, now = new Date()): MfaRequirement {
  if (u.mfaEnabledAt) return { kind: "ENROLLED" };
  if (!MFA_REQUIRED_ROLES.has(u.role)) return { kind: "OFFERED" };
  if (MFA_NO_GRACE_ROLES.has(u.role)) return { kind: "ENROL_NOW" };
  const since = u.mfaRequiredSince ?? now;
  const dueBy = new Date(since.getTime() + MFA_ENROLMENT_WINDOW_MS);
  return now < dueBy ? { kind: "GRACE", dueBy } : { kind: "ENROL_NOW" };
}

/** The first sign-in under the rule starts the 14-day window (a service function: route handlers don't write tables). */
export async function startMfaEnrolmentWindow(userId: string, now = new Date()): Promise<void> {
  const { prisma } = await import("@/lib/db");
  await prisma.user.updateMany({ where: { id: userId, mfaRequiredSince: null }, data: { mfaRequiredSince: now } });
}
