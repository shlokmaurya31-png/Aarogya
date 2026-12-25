import type { Role } from "@prisma/client";

import { ROLE_PERMISSIONS } from "./permissions";

/**
 * Who must have a second factor (an authenticator app, a passkey, or on a registered ward tablet the tablet itself).
 *
 *   required   security wave 2: every role that can read patient records, computed from ROLE_PERMISSIONS (any of
 *              RECORD_READ_PERMISSIONS), so a role that gains one is covered: doctors, nurses, front desk, lab and
 *              radiology technicians, pharmacists, billing staff, hospital admins; and every platform staff account
 *              (AAROGYA_ADMIN). 14 days from the first sign-in under the rule to enrol; after that, sign-in gives no
 *              session, only an enrolment step
 *   at once    AAROGYA_ADMIN and HOSPITAL_ADMIN have no 14 days (security wave 1)
 *   offered    everyone else: patients (their own record only), students, educators
 */
export const RECORD_READ_PERMISSIONS = ["patient:read", "clinical:chart:read", "encounter:read", "billing:view", "insurance:claim:review", "quality:incident:read"] as const;
const READERS = (Object.entries(ROLE_PERMISSIONS) as [Role, readonly string[]][]).filter(([, perms]) => perms.some((p) => (RECORD_READ_PERMISSIONS as readonly string[]).includes(p))).map(([r]) => r);
export const MFA_REQUIRED_ROLES: ReadonlySet<Role> = new Set<Role>(["AAROGYA_ADMIN", "MEDICAL_SUPERINTENDENT", "QUALITY_LEAD", ...READERS]);
export const MFA_ENROLMENT_WINDOW_MS = 14 * 86_400_000;
/** Roles that must enrol before their first session (no enrolment window). */
export const MFA_NO_GRACE_ROLES: ReadonlySet<Role> = new Set<Role>(["AAROGYA_ADMIN", "HOSPITAL_ADMIN"]);

export type MfaRequirement =
  | { kind: "OFFERED" }
  | { kind: "ENROLLED" }
  | { kind: "GRACE"; dueBy: Date }
  | { kind: "ENROL_NOW" };

/** `passkeys`: the account's live app passkeys (a passkey is a second factor in its own right, instead of the app). */
export function mfaRequirement(u: { role: Role; mfaEnabledAt: Date | null; mfaRequiredSince: Date | null; passkeys?: number }, now = new Date()): MfaRequirement {
  if (u.mfaEnabledAt || (u.passkeys ?? 0) > 0) return { kind: "ENROLLED" };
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
