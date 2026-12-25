import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { consoleAction } from "@/lib/platform/audit";
import { ConsoleError, may, type ConsoleActor } from "@/lib/platform/access";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { registerDoctor } from "@/lib/doctors/profile";
import { setUpClinic } from "./setup";
import { registerWalkIn } from "./queue";
import { startVisit, finishVisit } from "./visit";
import { signPrescription } from "./prescriptions";
import type { ClinicContext } from "./context";
export { isDemoFacility } from "./demoFlag";

/**
 * Clinic pilot (f) — the demo clinic, for showing Aarogya to a doctor in two minutes on a phone. Never mixed with real
 * tenants:
 *   - its own organisation, marked demo (Organization.demo) and its facility SYNTHETIC; "Demo" on every clinic screen
 *     (ClinicShell) and in its letterhead's name, so every printed prescription says so too;
 *   - its own doctor login, made for it: never listed in the directory, a DEMO registration number, its password
 *     random and shown once to the platform member who reset it; nothing it sends leaves (the messaging sender skips a
 *     demo facility's messages) and it can't order from a real lab;
 *   - seeded with synthetic patients only (no Person account, no real phone: the 90000 000xx range), three of them with
 *     a signed prescription (so a repeat is one tap), two waiting in today's queue.
 * Reset (platform staff, CHANGE): a fresh demo clinic and login; the previous ones are retired (their memberships
 * suspended, the login's password replaced and its sessions ended), kept, never deleted. A console action with its
 * audit row and PlatformActionRecorded event; the new clinic's own events (ClinicSetUp, DemoClinicReset) as well.
 */
export const DEMO_EMAIL_DOMAIN = "pilot-demo.aarogya.in";

const PATIENTS = [
  { fullName: "Asha Verma", sex: "FEMALE", ageYears: 54, lines: [{ inn: "Amlodipine", strength: "5 mg", form: "TAB", dose: "1", frequency: "OD", days: 30, timing: "AFTER_FOOD" }] },
  { fullName: "Rakesh Gupta", sex: "MALE", ageYears: 61, lines: [{ inn: "Metformin", strength: "500 mg", form: "TAB", dose: "1", frequency: "BD", days: 30, timing: "AFTER_FOOD" }, { inn: "Atorvastatin", strength: "10 mg", form: "TAB", dose: "1", frequency: "HS", days: 30, timing: "AFTER_FOOD" }] },
  { fullName: "Farah Khan", sex: "FEMALE", ageYears: 37, lines: [{ inn: "Levothyroxine", strength: "50 mcg", form: "TAB", dose: "1", frequency: "OD", days: 60, timing: "EMPTY_STOMACH" }] },
  { fullName: "Suresh Yadav", sex: "MALE", ageYears: 45, lines: [] },
  { fullName: "Meena Joshi", sex: "FEMALE", ageYears: 29, lines: [] },
] as const;

function ctxFor(userId: string, staffId: string, facilityId: string, organizationId: string, staff: unknown): ClinicContext {
  return {
    session: { userId, role: "DOCTOR", exp: Math.floor(Date.now() / 1000) + 600 },
    staff, staffId, facilityId, organizationId, facilityAdmin: true, orgAdmin: false,
  } as unknown as ClinicContext;
}

/** Platform staff: a fresh demo clinic and its login (the password shown once), the previous ones retired. */
export async function resetDemoClinic(actor: ConsoleActor) {
  if (!may(actor.role, "CHANGE")) throw new ConsoleError(403, "ROLE", "Your console role can't do this.");
  const suffix = randomBytes(4).toString("hex");
  const password = `${randomBytes(9).toString("base64url")}-Demo`;
  const email = `doctor-${suffix}@${DEMO_EMAIL_DOMAIN}`;

  // The demo doctor: a login made for the demo, its profile marked as a demo (DEMO registration), never listed.
  const user = await prisma.user.create({ data: { email, passwordHash: await hashPassword(password), role: "DOCTOR", displayName: "Dr. Demo (sample)" } });
  const staff = await prisma.hospitalStaffProfile.create({ data: { userId: user.id, displayRole: "Physician" } });
  await registerDoctor(user.id, { registrationNumber: `DEMO${suffix}`.toUpperCase(), stateCouncil: "DMC", registrationYear: 2012, specialties: ["GENERAL_MEDICINE"], languages: ["en", "hi"], qualifications: [{ degree: "MBBS", institution: "Sample data", year: 2011 }] });
  await prisma.doctorProfile.update({ where: { userId: user.id }, data: { verificationStatus: "VERIFIED", listed: false } });

  const set = await setUpClinic(user.id, {
    name: "Demo Clinic (sample data)", addressLines: ["Sample address, not a real clinic"], city: "New Delhi", pincode: "110017", phone: "+91 11 0000 0000",
    lat: 28.5245, lng: 77.2066, feeMinor: 50000, timings: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1440 }], rooms: ["Room 1"],
  });
  const facility = await prisma.facility.findUniqueOrThrow({ where: { id: set.facilityId }, select: { organizationId: true } });
  const organizationId = facility.organizationId!;

  // Marked demo before any patient is made; the previous demo clinics retired, in the same console action.
  const retired = await consoleAction({ actor, action: "demo.reset", targetType: "Organization", targetId: organizationId }, async (tx) => {
    await tx.organization.update({ where: { id: organizationId }, data: { demo: true } });
    await tx.facility.update({ where: { id: set.facilityId }, data: { dataClassification: "SYNTHETIC" } });
    await tx.practiceLocation.updateMany({ where: { facilityId: set.facilityId }, data: { active: false } });
    const old = await tx.organization.findMany({ where: { demo: true, id: { not: organizationId } }, select: { id: true, facilities: { select: { id: true } } } });
    const oldFacilities = old.flatMap((o) => o.facilities.map((f) => f.id));
    const oldUsers = (await tx.facilityMembership.findMany({ where: { facilityId: { in: oldFacilities } }, select: { userId: true } })).map((m) => m.userId);
    await tx.facilityMembership.updateMany({ where: { facilityId: { in: oldFacilities } }, data: { status: "SUSPENDED" } });
    const demoLogins = await tx.user.findMany({ where: { id: { in: oldUsers }, email: { endsWith: `@${DEMO_EMAIL_DOMAIN}` } }, select: { id: true } });
    for (const u of demoLogins) await tx.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(randomBytes(24).toString("base64url")) } });
    await tx.userSession.deleteMany({ where: { userId: { in: demoLogins.map((u) => u.id) } } });
    await emitFacilityEvent(tx, { type: "DemoClinicReset", aggregateType: "CLINIC", aggregateId: set.facilityId, facilityId: set.facilityId, actorUserId: actor.userId, payload: { facilityId: set.facilityId, retiredClinics: oldFacilities.length } });
    return oldFacilities.length;
  });

  // Synthetic patients: three seen with a prescription today, two waiting.
  const ctx = ctxFor(user.id, staff.id, set.facilityId, organizationId, staff);
  let n = 0;
  for (const p of PATIENTS) {
    n += 1;
    const tok = await registerWalkIn(ctx, { fullName: p.fullName, sex: p.sex, ageYears: p.ageYears, phone: `90000000${String(n).padStart(2, "0")}` });
    if (!p.lines.length) continue;
    const vis = await startVisit(ctx, { tokenId: tok.tokenId });
    await signPrescription(ctx, vis.encounterId, { lines: p.lines });
    await finishVisit(ctx, vis.encounterId, {});
  }
  return { email, password, facilityId: set.facilityId, retiredClinics: retired, note: "Shown once: copy the password now." };
}
