/**
 * Labs — fixtures for the lab gates: a lab set up through the real service by a verified doctor (its pathologist),
 * its technicians and desk, and a LabContext built as requireLabStaff builds it (an ACTIVE membership at a LAB, else
 * not found). The HTTP gate (verify-postgres-lab-tenancy) proves the route boundary; these prove the services.
 */
import { prisma } from "../../src/lib/db";
import { NotFoundError } from "../../src/lib/auth/rbac";
import { setUpLab } from "../../src/lib/lab/setup";
import type { LabContext } from "../../src/lib/lab/context";
import { ensurePrimaryMembership } from "../../prisma/seedData/staffMembership";
import { clinicDoctor } from "./clinicFixture";
import { tag } from "./shareFixture";

let seq = 0;

export function labBody(name: string, over: Record<string, unknown> = {}) {
  return { name, addressLines: ["4 Hauz Khas Market"], city: "New Delhi", pincode: "110016", phone: "+91 11 4100 0000", nablNumber: "MC-1234", homePincodes: ["110016", "110017"], ...over };
}

/** A verified doctor (the pathologist) with a lab set up through the real service. */
export async function labWithPathologist(v: { id: string }, name = `Lab ${tag} ${++seq}`, passwordHash?: string) {
  const d = await clinicDoctor(v, { name: `Dr Path ${++seq}`, passwordHash });
  const s = await setUpLab(d.userId, labBody(name));
  return { ...d, facilityId: s.facilityId };
}

/** A technician (also the phlebotomist) or desk login at a lab, as the lab's team service would add it. */
export async function labStaff(facilityId: string, role: "LAB_TECHNICIAN" | "FRONT_DESK" = "LAB_TECHNICIAN", passwordHash = "x") {
  seq += 1;
  const user = await prisma.user.create({ data: { email: `lab-${role.toLowerCase()}-${tag}-${seq}@verify.aarogya`, passwordHash, role, displayName: `Lab ${role} ${seq}` } });
  const staff = await prisma.hospitalStaffProfile.create({ data: { userId: user.id, displayRole: role } });
  await ensurePrimaryMembership(prisma, user.id, facilityId);
  return { userId: user.id, staffId: staff.id, email: user.email };
}

/** The context requireLabStaff would give this login at this facility (or not found). */
export async function labCtx(userId: string, facilityId: string): Promise<LabContext> {
  const [user, m, f, staff] = await Promise.all([
    prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    prisma.facilityMembership.findFirst({ where: { userId, facilityId, status: "ACTIVE" } }),
    prisma.facility.findUniqueOrThrow({ where: { id: facilityId }, select: { kind: true, organizationId: true } }),
    prisma.hospitalStaffProfile.findUnique({ where: { userId } }),
  ]);
  if (!m || f.kind !== "LAB" || !staff) throw new NotFoundError();
  return {
    session: { userId, role: user.role, exp: Math.floor(Date.now() / 1000) + 3600 } as unknown as LabContext["session"],
    staff, staffId: staff.id, facilityId, organizationId: f.organizationId, facilityAdmin: m.isAdmin, orgAdmin: false,
  };
}

/** A half-hour slot tomorrow at 09:00 India time (inside the booking window). */
export function tomorrowNine(now = new Date()): string {
  const d = new Date(now.getTime() + 86_400_000);
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return new Date(`${ymd}T09:00:00+05:30`).toISOString();
}
