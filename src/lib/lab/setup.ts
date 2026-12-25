import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { requireOwnDoctor } from "@/lib/doctors/profile";
import { writeFacilityAiSwitch } from "@/lib/ai/facilitySwitch";
import { councilLabel } from "@/lib/clinic/setup";
import { parseBody } from "@/lib/clinic/validate";
import { ensurePrimaryMembership } from "../../../prisma/seedData/staffMembership";
import { LAB_TEMPLATE } from "./template";
import { stateFromPincode } from "@/lib/platform/metrics/definitions";
import type { LabContext } from "./context";

/**
 * Labs — set-up (docs/LAB_DESIGN.md §1). A verified doctor (the lab's pathologist) gives the lab's name and address,
 * its NABL number if any, and the pincodes it collects from at home. One call makes the lab's organisation and its
 * facility of kind LAB, the pathologist as admin, LabSettings, the starter catalogue (copied into the lab's facility,
 * with the template's prices and its ranges marked demo data), and AI off, with LabSetUp.
 */
const SetupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  addressLines: z.array(z.string().trim().min(1).max(120)).min(1).max(3),
  city: z.string().trim().min(2).max(80),
  pincode: z.string().regex(/^\d{6}$/),
  phone: z.string().trim().regex(/^[0-9+ -]{8,16}$/).optional(),
  nablNumber: z.string().trim().regex(/^[A-Z0-9-]{4,20}$/).optional(),
  homePincodes: z.array(z.string().regex(/^\d{6}$/)).max(50).default([]),
}).strict();

export interface LabLetterhead { name: string; addressLines: string[]; phone?: string; nablNumber?: string }

export async function setUpLab(userId: string, body: unknown) {
  const b = parseBody(SetupSchema, body);
  const d = await requireOwnDoctor(userId);
  if (d.verificationStatus !== "VERIFIED") throw new ConflictError("Set up a lab once your registration is verified.");
  const letterhead: LabLetterhead = { name: b.name, addressLines: b.addressLines, ...(b.phone ? { phone: b.phone } : {}), ...(b.nablNumber ? { nablNumber: b.nablNumber } : {}) };
  const facilityId = await prisma.$transaction(async (tx) => {
    const org = await tx.organization.create({ data: { name: b.name, slug: `lab-${d.id}-${Date.now().toString(36)}`, status: "ACTIVE" } });
    const facility = await tx.facility.create({ data: { name: b.name, city: b.city, stateName: stateFromPincode(b.pincode), organizationId: org.id, status: "ACTIVE", kind: "LAB" } });
    const dept = await tx.department.create({ data: { facilityId: facility.id, name: "Laboratory" } });
    if (!(await tx.hospitalStaffProfile.findUnique({ where: { userId }, select: { id: true } }))) await tx.hospitalStaffProfile.create({ data: { userId, departmentId: dept.id, displayRole: "Pathologist" } });
    await ensurePrimaryMembership(tx, userId, facility.id, { isAdmin: true });
    await tx.labSettings.create({
      data: {
        facilityId: facility.id, letterhead: letterhead as unknown as Prisma.InputJsonValue, nablNumber: b.nablNumber ?? null,
        pathologistName: d.displayName, pathologistRegistration: `Reg. No. ${d.registrationNumber}, ${councilLabel(d.stateCouncil)}`,
        homePincodes: [...new Set(b.homePincodes)], createdByUserId: userId,
      },
    });
    const short = facility.id.slice(-8).toUpperCase();
    for (const t of LAB_TEMPLATE) {
      const row = await tx.labTestCatalog.create({ data: { facilityId: facility.id, code: `${short}-${t.code}`, name: t.name, category: t.category, specimenType: t.specimenType, resultType: "NUMERIC", unit: t.unit, priceMinor: t.priceMinor } });
      if (t.range) await tx.labReferenceRange.create({ data: { catalogTestId: row.id, unit: t.unit, ...t.range, isDemoData: true, sourceNote: "Starter range: as configured by the lab, pending the pathologist's confirmation" } });
    }
    await writeFacilityAiSwitch(tx, { facilityId: facility.id, enabled: false, reason: "Off by default for a new lab (lab set-up).", userId, via: "HOSPITAL_ADMIN" });
    await emitFacilityEvent(tx, { type: "LabSetUp", aggregateType: "LAB", aggregateId: facility.id, facilityId: facility.id, actorUserId: userId, payload: { facilityId: facility.id, kind: "LAB", tests: LAB_TEMPLATE.length } });
    return facility.id;
  });
  await recordAuditEvent("lab.setUp", userId, { tests: LAB_TEMPLATE.length }, { facilityId });
  return { facilityId };
}

/** The lab's own catalogue for its screens: every test, its price and whether it is offered. */
export async function labCatalogue(facilityId: string) {
  const rows = await prisma.labTestCatalog.findMany({ where: { facilityId }, orderBy: [{ category: "asc" }, { name: "asc" }], select: { id: true, code: true, name: true, category: true, specimenType: true, unit: true, priceMinor: true, active: true } });
  return { tests: rows };
}

const PriceSchema = z.object({ priceMinor: z.number().int().min(0).max(100_000_00).optional(), active: z.boolean().optional() }).strict();

export async function updateLabTest(ctx: LabContext, catalogTestId: string, body: unknown) {
  if (!ctx.facilityAdmin) throw new NotFoundError();
  const b = parseBody(PriceSchema, body);
  if (b.priceMinor === undefined && b.active === undefined) throw new BadRequestError("Nothing to change.");
  const t = await prisma.labTestCatalog.findUnique({ where: { id: catalogTestId }, select: { id: true, facilityId: true } });
  if (!t || t.facilityId !== ctx.facilityId) throw new NotFoundError();
  await prisma.$transaction(async (tx) => {
    await tx.labTestCatalog.update({ where: { id: t.id }, data: { ...(b.priceMinor !== undefined ? { priceMinor: b.priceMinor } : {}), ...(b.active !== undefined ? { active: b.active } : {}) } });
    const action = b.priceMinor !== undefined ? "PRICE" : b.active ? "ENABLED" : "DISABLED";
    await emitFacilityEvent(tx, { type: "LabCatalogueChanged", aggregateType: "LAB", aggregateId: ctx.facilityId, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { facilityId: ctx.facilityId, catalogTestId: t.id, action } });
  });
  return labCatalogue(ctx.facilityId);
}

/** What anyone may see about a lab's tests: name, sample, price. Only offered tests at an ACTIVE lab. */
export async function publicLabs(pincode?: string | null) {
  const labs = await prisma.facility.findMany({ where: { kind: "LAB", status: "ACTIVE", organization: { demo: false } }, select: { id: true, name: true, city: true }, orderBy: { name: "asc" }, take: 100 });
  const settings = await prisma.labSettings.findMany({ where: { facilityId: { in: labs.map((l) => l.id) } }, select: { facilityId: true, homePincodes: true, nablNumber: true } });
  const tests = await prisma.labTestCatalog.findMany({ where: { facilityId: { in: labs.map((l) => l.id) }, active: true, priceMinor: { not: null } }, select: { id: true, facilityId: true, name: true, specimenType: true, priceMinor: true }, orderBy: { name: "asc" } });
  return {
    labs: labs.flatMap((l) => {
      const s = settings.find((x) => x.facilityId === l.id);
      if (!s) return [];
      return [{ facilityId: l.id, name: l.name, city: l.city, nabl: !!s.nablNumber, homeCollection: pincode ? s.homePincodes.includes(pincode) : s.homePincodes.length > 0, tests: tests.filter((t) => t.facilityId === l.id).map((t) => ({ id: t.id, name: t.name, sample: t.specimenType, priceMinor: t.priceMinor! })) }];
    }),
  };
}

// ── The lab's team ──────────────────────────────────────────────────────────

/** Decided: a lab team is pathologists (DOCTOR), technicians and phlebotomists (LAB_TECHNICIAN) and the desk. */
const LAB_ROLES = ["DOCTOR", "LAB_TECHNICIAN", "FRONT_DESK"] as const;
const AddSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200) }).strict();

export async function labTeam(facilityId: string) {
  const rows = await prisma.facilityMembership.findMany({ where: { facilityId, status: "ACTIVE" }, select: { id: true, isAdmin: true, user: { select: { id: true, displayName: true, role: true } } }, orderBy: { createdAt: "asc" } });
  return { team: rows.map((r) => ({ membershipId: r.id, userId: r.user.id, name: r.user.displayName, role: r.user.role, admin: r.isAdmin })) };
}

export async function addLabStaff(ctx: LabContext, body: unknown) {
  if (!ctx.facilityAdmin) throw new NotFoundError();
  const { email } = parseBody(AddSchema, body);
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  if (!user || !(LAB_ROLES as readonly string[]).includes(user.role)) throw new BadRequestError("No staff login with that email. Ask them to create their Aarogya account first.");
  const role = user.role as (typeof LAB_ROLES)[number];
  if (role === "DOCTOR" && (await prisma.doctorProfile.findUnique({ where: { userId: user.id }, select: { verificationStatus: true } }))?.verificationStatus !== "VERIFIED") throw new BadRequestError("A pathologist joins once their registration is verified.");
  const staff = await prisma.hospitalStaffProfile.findUnique({ where: { userId: user.id }, select: { status: true } });
  if (!staff || staff.status !== "ACTIVE") throw new BadRequestError("No staff login with that email. Ask them to create their Aarogya account first.");
  const m = await prisma.$transaction(async (tx) => {
    const existing = await tx.facilityMembership.findUnique({ where: { userId_facilityId: { userId: user.id, facilityId: ctx.facilityId } } });
    if (existing?.status === "ACTIVE") throw new ConflictError("Already in this lab.");
    const m = existing
      ? await tx.facilityMembership.update({ where: { id: existing.id }, data: { status: "ACTIVE", isAdmin: false } })
      : await tx.facilityMembership.create({ data: { userId: user.id, facilityId: ctx.facilityId, status: "ACTIVE", isAdmin: false, isPrimary: false } });
    await emitFacilityEvent(tx, { type: "LabStaffChanged", aggregateType: "LAB", aggregateId: ctx.facilityId, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { facilityId: ctx.facilityId, membershipId: m.id, role, to: "ACTIVE" } });
    return m;
  });
  await recordAuditEvent("lab.staffAdded", ctx.session.userId, { membershipId: m.id, role }, { facilityId: ctx.facilityId });
  return { membershipId: m.id, role };
}
