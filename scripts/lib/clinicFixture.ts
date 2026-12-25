/**
 * Clinic first — fixtures for the clinic gates: verified DOCTOR logins with no hospital membership, a clinic set up
 * through the real set-up service, its staff, and a ClinicContext built as requireClinicStaff builds it (an ACTIVE
 * membership at a CLINIC, else not found). The HTTP gate (verify-postgres-clinic-tenancy) proves the route boundary;
 * these service gates prove the services keep to the context they're given.
 */
import { prisma } from "../../src/lib/db";
import { NotFoundError } from "../../src/lib/auth/rbac";
import { registerDoctor } from "../../src/lib/doctors/profile";
import { decideVerification, submitVerification } from "../../src/lib/doctors/verification";
import { setUpClinic } from "../../src/lib/clinic/setup";
import type { ClinicContext } from "../../src/lib/clinic/context";
import { ensurePrimaryMembership } from "../../prisma/seedData/staffMembership";
import { linkAccountForGate } from "./personFixture";
import { sharer, tag } from "./shareFixture";
import { verifiedPhone } from "./householdFixture";

let seq = 0;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

export async function platformVerifier() {
  seq += 1;
  return prisma.user.create({ data: { email: `cl-verifier-${tag}-${seq}@verify.aarogya`, passwordHash: "x", role: "AAROGYA_ADMIN", displayName: `Verifier ${seq}` } });
}

/** A DOCTOR login (no hospital membership), registered and, unless `verify` is false, verified. */
export async function clinicDoctor(v: { id: string }, opts: { name?: string; verify?: boolean; passwordHash?: string } = {}) {
  seq += 1;
  const user = await prisma.user.create({ data: { email: `cl-doctor-${tag}-${seq}@verify.aarogya`, passwordHash: opts.passwordHash ?? "x", role: "DOCTOR", displayName: opts.name ?? `Dr Clinic ${seq}` } });
  const staff = await prisma.hospitalStaffProfile.create({ data: { userId: user.id, displayRole: "Physician" } });
  const doctor = await registerDoctor(user.id, {
    registrationNumber: `CL${tag}${seq}`.toUpperCase(), stateCouncil: "DMC", registrationYear: 2012,
    specialties: ["GENERAL_MEDICINE"], languages: ["en", "hi"], qualifications: [{ degree: "MBBS", institution: "Gate Medical College", year: 2011 }],
  });
  if (opts.verify !== false) {
    const c = await submitVerification(user.id, [{ bytes: PDF, contentType: "application/pdf", originalName: "registration.pdf" }]);
    await decideVerification(v.id, c.caseId, { decision: "APPROVE" });
  }
  return { userId: user.id, staffId: staff.id, doctorId: doctor.id, email: user.email };
}

export function setupBody(name: string, over: Record<string, unknown> = {}) {
  return {
    name, addressLines: ["12 Lajpat Nagar Market", "Block C"], city: "New Delhi", pincode: "110024", phone: "+91 11 4000 0000",
    lat: 28.5677, lng: 77.2433, feeMinor: 40000, timings: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1440 }],
    rooms: ["Room 1", "Room 2"], ...over,
  };
}

/** A verified doctor with a clinic set up through the real service. */
export async function clinicWithDoctor(v: { id: string }, name = `Clinic ${tag} ${++seq}`) {
  const d = await clinicDoctor(v);
  const s = await setUpClinic(d.userId, setupBody(name));
  return { ...d, facilityId: s.facilityId, locationId: s.locationId };
}

/** A staff login (FRONT_DESK etc.) at a clinic, as the clinic's team service would add it. */
export async function clinicStaff(facilityId: string, role: "FRONT_DESK" | "DOCTOR" = "FRONT_DESK", passwordHash = "x") {
  seq += 1;
  const user = await prisma.user.create({ data: { email: `cl-${role.toLowerCase()}-${tag}-${seq}@verify.aarogya`, passwordHash, role, displayName: `Clinic ${role} ${seq}` } });
  const staff = await prisma.hospitalStaffProfile.create({ data: { userId: user.id, displayRole: role } });
  await ensurePrimaryMembership(prisma, user.id, facilityId);
  return { userId: user.id, staffId: staff.id, email: user.email };
}

/** The context requireClinicStaff would give this login at this facility (or not found). */
export async function clinicCtx(userId: string, facilityId: string): Promise<ClinicContext> {
  const [user, m, f, staff] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    prisma.facilityMembership.findFirst({ where: { userId, facilityId, status: "ACTIVE" } }),
    prisma.facility.findUniqueOrThrow({ where: { id: facilityId }, select: { kind: true, organizationId: true } }),
    prisma.hospitalStaffProfile.findUnique({ where: { userId } }),
  ]);
  if (!m || f.kind !== "CLINIC" || !staff) throw new NotFoundError();
  return {
    session: { userId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 } as unknown as ClinicContext["session"],
    staff, staffId: staff.id, facilityId, organizationId: f.organizationId, facilityAdmin: m.isAdmin, orgAdmin: false,
  };
}

/** A person with an Aarogya account and a verified phone, linked to a patient record at `facilityId`. */
export async function linkedPatient(facilityId: string) {
  const p = await sharer();
  const phone = await verifiedPhone(p.personId);
  seq += 1;
  const patient = await prisma.patient.create({ data: { uhid: `CLP-${tag}-${seq}`, facilityId, fullName: `Linked ${tag} ${seq}`, sex: "F", phone, dob: new Date("1960-05-05") } });
  await linkAccountForGate(prisma, p.userId, patient.id);
  return { ...p, phone, patientId: patient.id };
}

export const events = (facilityId: string, type: string) => prisma.domainEventOutbox.findMany({ where: { facilityId, eventType: type }, orderBy: { createdAt: "asc" } });
