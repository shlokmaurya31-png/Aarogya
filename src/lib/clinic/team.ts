import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSession, sessionTokenHash } from "@/lib/auth/session";
import { BadRequestError, ConflictError, NotFoundError, UnauthorizedError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { kindOf, surfaceFor } from "@/lib/providers/kind";
import { parseBody } from "./validate";

/**
 * Clinic first — one doctor, several places (docs/PROVIDER_MODEL_DESIGN.md §4), and the clinic's staff.
 *
 * The switcher lists the login's ACTIVE memberships at ACTIVE facilities and sets the session's active facility to one
 * of them. Every clinic route re-checks that choice through the tenant context on each request, so a stale or forged
 * choice is a 404, never another clinic's data. Switching changes no clinical data (audited; a session's state, not a
 * domain event: emitExemptions).
 */
export async function myFacilities(userId: string) {
  const rows = await prisma.facilityMembership.findMany({
    where: { userId, status: "ACTIVE", facility: { status: "ACTIVE" } },
    select: { facilityId: true, isAdmin: true, facility: { select: { name: true, kind: true, city: true } } },
    orderBy: { facility: { name: "asc" } },
  });
  return rows.map((r) => ({ facilityId: r.facilityId, name: r.facility.name, city: r.facility.city, kind: kindOf(r.facility.kind), admin: r.isAdmin, surface: surfaceFor(kindOf(r.facility.kind)) }));
}

const SwitchSchema = z.object({ facilityId: z.string().min(1).max(64) }).strict();

export async function switchActiveFacility(body: unknown) {
  const { facilityId } = parseBody(SwitchSchema, body);
  const s = await getSession();
  if (!s?.sid) throw new UnauthorizedError();
  const mine = await myFacilities(s.userId);
  const target = mine.find((f) => f.facilityId === facilityId);
  if (!target) throw new NotFoundError();
  const r = await prisma.userSession.updateMany({ where: { tokenHash: sessionTokenHash(s.sid), userId: s.userId, revokedAt: null }, data: { activeFacilityId: facilityId } });
  if (r.count !== 1) throw new UnauthorizedError();
  await recordAuditEvent("clinic.activeFacilitySwitched", s.userId, { kind: target.kind }, { facilityId });
  return { facilityId, kind: target.kind, surface: target.surface };
}

// ── Staff ─────────────────────────────────────────────────────────────────

/** Decided: a clinic team is doctors and the front desk (the only roles holding clinic:run); billing and pharmacy are the desk's job at a small clinic. */
const STAFF_ROLES = ["DOCTOR", "FRONT_DESK"] as const;
const AddStaffSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200) }).strict();

/** The clinic's team: name, role and whether they are an admin. No contact details. */
export async function clinicTeam(facilityId: string) {
  const rows = await prisma.facilityMembership.findMany({
    where: { facilityId, status: "ACTIVE" },
    select: { id: true, isAdmin: true, user: { select: { id: true, displayName: true, role: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => ({ membershipId: r.id, userId: r.user.id, name: r.user.displayName, role: r.user.role, admin: r.isAdmin }));
}

/**
 * The clinic's admin adds an existing Aarogya staff login (a doctor, front desk, billing or pharmacist account) by
 * its email. A doctor must be verified; a clinic has at most 10 doctors (decided Q15). The added member is never an
 * admin. Their role is their login's: the clinic can't widen it.
 */
export async function addClinicStaff(actor: { userId: string; facilityId: string; facilityAdmin: boolean }, body: unknown) {
  if (!actor.facilityAdmin) throw new NotFoundError();
  const { email } = parseBody(AddStaffSchema, body);
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  // The same answer for "no such login" and "not a staff login": the admin learns nothing about other accounts.
  if (!user || !(STAFF_ROLES as readonly string[]).includes(user.role)) throw new BadRequestError("No staff login with that email. Ask them to create their Aarogya account first.");
  const role = user.role as (typeof STAFF_ROLES)[number];
  if (role === "DOCTOR") {
    const d = await prisma.doctorProfile.findUnique({ where: { userId: user.id }, select: { verificationStatus: true } });
    if (d?.verificationStatus !== "VERIFIED") throw new BadRequestError("A doctor joins a clinic once their registration is verified.");
  }
  const staff = await prisma.hospitalStaffProfile.findUnique({ where: { userId: user.id }, select: { id: true, status: true } });
  if (!staff || staff.status !== "ACTIVE") throw new BadRequestError("No staff login with that email. Ask them to create their Aarogya account first.");
  const settings = await prisma.clinicSettings.findUnique({ where: { facilityId: actor.facilityId }, select: { maxDoctors: true } });
  if (!settings) throw new NotFoundError();
  const membership = await prisma.$transaction(async (tx) => {
    if (role === "DOCTOR") {
      const doctors = await tx.facilityMembership.count({ where: { facilityId: actor.facilityId, status: "ACTIVE", user: { role: "DOCTOR" } } });
      if (doctors >= settings.maxDoctors) throw new ConflictError(`A clinic has at most ${settings.maxDoctors} doctors. A larger practice moves to the Hospital OS.`);
    }
    const existing = await tx.facilityMembership.findUnique({ where: { userId_facilityId: { userId: user.id, facilityId: actor.facilityId } } });
    if (existing?.status === "ACTIVE") throw new ConflictError("Already in this clinic.");
    const m = existing
      ? await tx.facilityMembership.update({ where: { id: existing.id }, data: { status: "ACTIVE", isAdmin: false } })
      : await tx.facilityMembership.create({ data: { userId: user.id, facilityId: actor.facilityId, status: "ACTIVE", isAdmin: false, isPrimary: false } });
    await emitFacilityEvent(tx, { type: "ClinicStaffChanged", aggregateType: "CLINIC", aggregateId: actor.facilityId, facilityId: actor.facilityId, actorUserId: actor.userId, payload: { facilityId: actor.facilityId, membershipId: m.id, role, to: "ACTIVE" } });
    return m;
  });
  await recordAuditEvent("clinic.staffAdded", actor.userId, { membershipId: membership.id, role }, { facilityId: actor.facilityId });
  return { membershipId: membership.id, role };
}

/** The clinic's admin removes a member (never themselves: a clinic always keeps an admin). */
export async function removeClinicStaff(actor: { userId: string; facilityId: string; facilityAdmin: boolean }, membershipId: string) {
  if (!actor.facilityAdmin) throw new NotFoundError();
  const m = await prisma.facilityMembership.findUnique({ where: { id: membershipId }, select: { id: true, facilityId: true, userId: true, status: true, user: { select: { role: true } } } });
  if (!m || m.facilityId !== actor.facilityId || m.status !== "ACTIVE") throw new NotFoundError();
  if (m.userId === actor.userId) throw new BadRequestError("You can't remove yourself from your own clinic.");
  const role = (STAFF_ROLES as readonly string[]).includes(m.user.role) ? (m.user.role as (typeof STAFF_ROLES)[number]) : "FRONT_DESK";
  await prisma.$transaction(async (tx) => {
    const r = await tx.facilityMembership.updateMany({ where: { id: m.id, status: "ACTIVE" }, data: { status: "SUSPENDED", isAdmin: false } });
    if (r.count !== 1) throw new ConflictError("This member changed in the meantime.");
    // A session that had this clinic active falls back to the home facility (and is refused here from now on).
    await tx.userSession.updateMany({ where: { userId: m.userId, activeFacilityId: actor.facilityId }, data: { activeFacilityId: null } });
    await emitFacilityEvent(tx, { type: "ClinicStaffChanged", aggregateType: "CLINIC", aggregateId: actor.facilityId, facilityId: actor.facilityId, actorUserId: actor.userId, payload: { facilityId: actor.facilityId, membershipId: m.id, role, to: "REMOVED" } });
  });
  await recordAuditEvent("clinic.staffRemoved", actor.userId, { membershipId: m.id }, { facilityId: actor.facilityId });
  return { removed: true };
}
