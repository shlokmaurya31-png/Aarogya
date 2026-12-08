import { z } from "zod";
import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { isDemoFacility } from "@/lib/clinic/demoFlag";
import { BadRequestError, ConflictError, NotFoundError, TooManyRequestsError } from "@/lib/auth/rbac";
import { rateLimit } from "@/lib/auth/rateLimit";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitDomainEvent } from "@/lib/events/emit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { parseBody } from "@/lib/clinic/validate";
import type { ClinicContext } from "@/lib/clinic/context";
import { recordActiveLink } from "@/lib/person/person";
import { requireOwnedPerson } from "@/lib/person/access";
import { requireProxy } from "@/lib/household/grants";
import { logProxy } from "@/lib/household/proxy";
import { getStorageAdapter } from "@/lib/storage";
import { createOrderEnvelope } from "@/lib/hospital/orderEnvelope";
import { syncOrderStatus } from "@/lib/hospital/orderEnvelope";
import { accessionSpecimen } from "@/lib/hospital/specimenLifecycle";
import { generateAndStoreDocument } from "@/lib/documents/service";
import { recordStaffAccess } from "@/lib/audit/recordAccess";
import { ageInYears } from "@/lib/patient/age";
import { appNow } from "@/lib/time/clock";
import { minuteOfDay } from "@/lib/time/zone";
import { sealAddress } from "./address";
import type { LabContext } from "./context";

/**
 * Labs — orders in (docs/LAB_DESIGN.md §3). A doctor's requisition to a named lab, or a person's booking (theirs, or a
 * member's by a proxy with BOOK). The lab sees the patient's name, age, sex and phone and the tests: never their
 * history. Accepting makes, in one transaction with its events, the lab's own record of the patient (linked to the
 * Person), a visit (an OPD encounter at the lab), the accession, and one Hospital OS LabOrder and specimen per test.
 */
const TZ = "Asia/Kolkata";
const Id = z.string().min(1).max(64);
type Test = { catalogTestId: string; code: string; name: string; priceMinor: number | null };

async function labTests(labFacilityId: string, ids: string[]): Promise<Test[]> {
  const lab = await prisma.facility.findUnique({ where: { id: labFacilityId }, select: { kind: true, status: true } });
  if (lab?.kind !== "LAB" || lab.status !== "ACTIVE" || !(await prisma.labSettings.findUnique({ where: { facilityId: labFacilityId }, select: { id: true } }))) throw new NotFoundError();
  const rows = await prisma.labTestCatalog.findMany({ where: { id: { in: [...new Set(ids)] }, facilityId: labFacilityId, active: true }, select: { id: true, code: true, name: true, priceMinor: true } });
  if (rows.length !== new Set(ids).size) throw new BadRequestError("A test isn't offered by this lab.");
  return rows.map((r) => ({ catalogTestId: r.id, code: r.code, name: r.name, priceMinor: r.priceMinor }));
}

// ── A doctor's requisition (the clinic side) ─────────────────────────────────

const RequisitionSchema = z.object({ labFacilityId: Id, catalogTestIds: z.array(Id).min(1).max(20) }).strict();

async function clinicVisit(ctx: ClinicContext, encounterId: string) {
  const e = await prisma.encounter.findUnique({ where: { id: encounterId }, select: { id: true, facilityId: true, patientId: true } });
  if (!e || e.facilityId !== ctx.facilityId) throw new NotFoundError();
  return e;
}

/** The doctor orders tests from a named lab for this visit's patient; the lab is told (LabRequisitionChanged). */
export async function orderLabTests(ctx: ClinicContext, encounterId: string, body: unknown) {
  const b = parseBody(RequisitionSchema, body);
  if (await isDemoFacility(ctx.facilityId)) throw new ConflictError("The demo clinic doesn't send orders to a lab.");
  const rl = await rateLimit(`lab-requisition:${ctx.session.userId}`, 200, 86_400_000);
  if (!rl.allowed) throw new TooManyRequestsError(rl.retryAfterMs, "Too many lab orders today. Try again tomorrow.");
  const e = await clinicVisit(ctx, encounterId);
  const tests = await labTests(b.labFacilityId, b.catalogTestIds);
  const link = await prisma.personPatientLink.findFirst({ where: { patientId: e.patientId, status: "ACTIVE" }, select: { personId: true } });
  const r = await prisma.$transaction(async (tx) => {
    const r = await tx.labRequisition.create({ data: { facilityId: ctx.facilityId, orderingStaffId: ctx.staffId, orderingUserId: ctx.session.userId, encounterId: e.id, patientId: e.patientId, personId: link?.personId ?? null, labFacilityId: b.labFacilityId, tests: tests as unknown as Prisma.InputJsonValue } });
    await emitFacilityEvent(tx, { type: "LabRequisitionChanged", aggregateType: "LAB_REQUISITION", aggregateId: r.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: e.id, payload: { requisitionId: r.id, orderingFacilityId: ctx.facilityId, labFacilityId: b.labFacilityId, from: null, to: "REQUESTED", tests: tests.length } });
    return r;
  });
  await recordAuditEvent("lab.requisitionCreated", ctx.session.userId, { requisitionId: r.id, tests: tests.length }, { facilityId: ctx.facilityId });
  return { id: r.id, status: r.status, tests: tests.map((t) => t.name) };
}

/** The printed requisition the patient can carry to the lab (a referral letter on the clinic's letterhead). */
export async function printRequisition(ctx: ClinicContext, requisitionId: string) {
  const r = await prisma.labRequisition.findUnique({ where: { id: requisitionId } });
  if (!r || r.facilityId !== ctx.facilityId) throw new NotFoundError();
  const [patient, lab, settings, doctor] = await Promise.all([
    prisma.patient.findUniqueOrThrow({ where: { id: r.patientId }, select: { fullName: true, uhid: true, sex: true, dob: true } }),
    prisma.facility.findUniqueOrThrow({ where: { id: r.labFacilityId }, select: { name: true, city: true } }),
    prisma.clinicSettings.findUnique({ where: { facilityId: ctx.facilityId }, select: { letterhead: true } }),
    prisma.doctorProfile.findUnique({ where: { userId: ctx.session.userId }, select: { displayName: true, registrationNumber: true, stateCouncil: true } }),
  ]);
  if (!settings) throw new NotFoundError();
  const lh = settings.letterhead as unknown as { name: string; addressLines: string[]; phone?: string; registrationLines: string[] };
  const tests = r.tests as unknown as Test[];
  const doc = await generateAndStoreDocument(
    {
      type: "referral-letter",
      patient: { name: patient.fullName, uhid: patient.uhid, ageSex: `${ageInYears(patient.dob) ?? "?"} y / ${patient.sex.charAt(0)}` },
      referredTo: `${lab.name}${lab.city ? `, ${lab.city}` : ""}`,
      reason: `Laboratory tests (requisition ${r.id.slice(-8).toUpperCase()})`,
      clinicalSummary: tests.map((t, i) => `${i + 1}. ${t.name}`).join("\n"),
    },
    {
      facilityId: ctx.facilityId, issuedByUserId: ctx.session.userId, patientId: r.patientId, encounterId: r.encounterId,
      letterhead: { facilityName: lh.name, addressLines: lh.addressLines, ...(lh.phone ? { contactLine: `Phone ${lh.phone}` } : {}), ...(doctor ? { authorName: doctor.displayName, authorRegistration: `Reg. No. ${doctor.registrationNumber} (${doctor.stateCouncil.replace(/_/g, " ")})` } : {}) },
    },
  );
  return { downloadUrl: doc.downloadUrl };
}

/**
 * The visit's lab orders as the ordering clinic sees them: the lab, the tests, the status, and once REPORTED the
 * verified results of that requisition only (LABS for this order, never the lab's other records). Each read of
 * results is in the person's access log and the clinic's record-access log.
 */
export async function visitRequisitions(ctx: ClinicContext, encounterId: string) {
  const e = await clinicVisit(ctx, encounterId);
  const rows = await prisma.labRequisition.findMany({ where: { facilityId: ctx.facilityId, encounterId: e.id }, orderBy: { createdAt: "asc" } });
  const labs = await prisma.facility.findMany({ where: { id: { in: rows.map((r) => r.labFacilityId) } }, select: { id: true, name: true } });
  const out = [];
  for (const r of rows) {
    let results: { test: string; value: string; unit: string | null; range: string | null; flag: string | null; critical: boolean }[] = [];
    if (r.status === "REPORTED" && r.accessionId) {
      const acc = await prisma.labAccession.findUniqueOrThrow({ where: { id: r.accessionId }, select: { encounterId: true, patientId: true } });
      const rs = await prisma.labResult.findMany({ where: { labOrder: { encounterId: acc.encounterId }, isCurrent: true, status: "VERIFIED" }, select: { value: true, unit: true, referenceRange: true, abnormalFlag: true, isCritical: true, labOrder: { select: { testName: true } } }, orderBy: { resultedAt: "asc" } });
      results = rs.map((x) => ({ test: x.labOrder.testName, value: x.value, unit: x.unit, range: x.referenceRange, flag: x.abnormalFlag, critical: x.isCritical }));
      // One read, one entry in each log: recordStaffAccess writes the record-access log and the linked person's access log.
      await recordStaffAccess({ actorUserId: ctx.session.userId, actorRole: ctx.session.role, facilityId: ctx.facilityId, patientId: r.patientId, surface: "CHART" });
    }
    out.push({ id: r.id, lab: labs.find((l) => l.id === r.labFacilityId)?.name ?? "", status: r.status, declineReason: r.declineReason, tests: (r.tests as unknown as Test[]).map((t) => t.name), results });
  }
  return { requisitions: out };
}

/** The labs and their offered tests, for the doctor's order form. */
export async function labsForOrdering(clinicFacilityId?: string) {
  const { publicLabs } = await import("./setup");
  // Clinic pilot (f): the demo clinic's synthetic patients never go to a lab.
  if (clinicFacilityId && (await isDemoFacility(clinicFacilityId))) return { labs: [], demo: true };
  return publicLabs(null);
}

// ── A person's booking ─────────────────────────────────────────────────────

const BookSchema = z.object({
  labFacilityId: Id,
  /** Ignored for a doctor's requisition (its tests are the requisition's); required otherwise. */
  catalogTestIds: z.array(Id).min(1).max(20).optional(),
  /** A slot for a doctor's requisition to this lab (the person's own, or a member's with BOOK). */
  requisitionId: Id.optional(),
  memberPersonId: Id.optional(),
  slotStart: z.string().datetime(),
  homeCollection: z.boolean().default(false),
  pincode: z.string().regex(/^\d{6}$/).optional(),
  address: z.string().trim().min(10).max(300).optional(),
}).strict();
const SLOT_CAPACITY = 6;

/** Book a test (for oneself, or for a member with BOOK: logged in the member's access log); the lab confirms it. */
export async function bookLabTest(userId: string, body: unknown) {
  const b = parseBody(BookSchema, body);
  const own = await requireOwnedPerson(userId);
  // Database-backed: 20 bookings a day per booker (theirs and their family's together).
  const rl = await rateLimit(`lab-booking:${own}`, 20, 86_400_000);
  if (!rl.allowed) throw new TooManyRequestsError(rl.retryAfterMs, "You've made many bookings today. Try again tomorrow.");
  let personId = own;
  if (b.memberPersonId && b.memberPersonId !== own) {
    const p = await requireProxy(userId, b.memberPersonId, "BOOK");
    personId = b.memberPersonId;
    await logProxy(p, userId, "BOOK_LAB_TEST");
  }
  let tests: Test[];
  if (b.requisitionId) {
    const r = await prisma.labRequisition.findUnique({ where: { id: b.requisitionId }, select: { personId: true, labFacilityId: true, status: true } });
    if (!r || r.personId !== personId || r.labFacilityId !== b.labFacilityId) throw new NotFoundError();
    if (r.status !== "REQUESTED") throw new ConflictError("The lab has already taken this order.");
    if (await prisma.labBooking.findFirst({ where: { requisitionId: b.requisitionId, status: { in: ["REQUESTED", "ACCEPTED"] } }, select: { id: true } })) throw new ConflictError("This order already has a booking.");
    tests = (await prisma.labRequisition.findUniqueOrThrow({ where: { id: b.requisitionId }, select: { tests: true } })).tests as unknown as Test[];
  } else {
    if (!b.catalogTestIds?.length) throw new BadRequestError("Choose at least one test.");
    tests = await labTests(b.labFacilityId, b.catalogTestIds);
  }
  const slot = new Date(b.slotStart);
  const m = minuteOfDay(slot, TZ);
  if (slot.getTime() < appNow().getTime() + 30 * 60_000 || slot.getTime() > appNow().getTime() + 14 * 86_400_000 || m < 7 * 60 || m > 19 * 60 || m % 30 !== 0) throw new BadRequestError("Choose a half-hour slot between 7 am and 7 pm, from 30 minutes to 14 days ahead.");
  if (b.homeCollection) {
    const s = await prisma.labSettings.findUnique({ where: { facilityId: b.labFacilityId }, select: { homePincodes: true } });
    if (!b.pincode || !b.address) throw new BadRequestError("Home collection needs the address and pincode.");
    if (!s?.homePincodes.includes(b.pincode)) throw new BadRequestError("This lab doesn't collect from that pincode.");
  }
  const booking = await prisma.$transaction(async (tx) => {
    if ((await tx.labBooking.count({ where: { labFacilityId: b.labFacilityId, slotStart: slot, status: { in: ["REQUESTED", "ACCEPTED"] } } })) >= SLOT_CAPACITY) throw new ConflictError("That slot is full. Choose another.");
    const row = await tx.labBooking.create({ data: { personId, bookedByPersonId: own, labFacilityId: b.labFacilityId, requisitionId: b.requisitionId ?? null, tests: tests as unknown as Prisma.InputJsonValue, homeCollection: b.homeCollection, slotStart: slot, pincode: b.homeCollection ? b.pincode : null } });
    if (b.homeCollection && b.address) {
      const sealed = sealAddress(row.id, b.address);
      await tx.labBooking.update({ where: { id: row.id }, data: { addressCipher: sealed.cipher, addressKeyVersion: sealed.version } });
    }
    await emitDomainEvent(tx, { type: "LabBookingChanged", aggregateId: row.id, personId, actorUserId: userId, payload: { bookingId: row.id, personId, labFacilityId: b.labFacilityId, from: null, to: "REQUESTED", homeCollection: b.homeCollection } });
    return row;
  });
  await recordAuditEvent("lab.booked", userId, { bookingId: booking.id, proxy: personId !== own, homeCollection: b.homeCollection });
  return { id: booking.id, status: booking.status, totalMinor: tests.reduce((s, t) => s + (t.priceMinor ?? 0), 0) };
}

/** The person's bookings (or a member's, with VIEW and LABS). */
export async function myLabBookings(userId: string, memberPersonId?: string | null) {
  const own = await requireOwnedPerson(userId);
  let personId = own;
  if (memberPersonId && memberPersonId !== own) {
    const p = await requireProxy(userId, memberPersonId, "VIEW");
    if (!p.categories.includes("LABS")) throw new NotFoundError();
    personId = memberPersonId;
  }
  const rows = await prisma.labBooking.findMany({ where: { personId }, orderBy: { createdAt: "desc" }, take: 50 });
  const reported = await prisma.labAccession.findMany({ where: { bookingId: { in: rows.filter((r) => r.status === "REPORTED").map((r) => r.id) }, documentId: { not: null } }, select: { bookingId: true, amendments: true } });
  const withReport = new Set(reported.map((x) => x.bookingId));
  const amended = new Set(reported.filter((x) => x.amendments > 0).map((x) => x.bookingId));
  // A doctor's orders still to be booked: the lab named, the tests, the doctor; never the visit's notes.
  const reqs = await prisma.labRequisition.findMany({ where: { personId, status: "REQUESTED" }, orderBy: { createdAt: "desc" }, take: 20 });
  const open = reqs.filter((r) => !rows.some((b) => b.requisitionId === r.id && (b.status === "REQUESTED" || b.status === "ACCEPTED")));
  const labs = await prisma.facility.findMany({ where: { id: { in: [...rows.map((r) => r.labFacilityId), ...open.map((r) => r.labFacilityId)] } }, select: { id: true, name: true } });
  const doctors = await prisma.hospitalStaffProfile.findMany({ where: { id: { in: open.map((r) => r.orderingStaffId) } }, select: { id: true, user: { select: { displayName: true } } } });
  return {
    orders: open.map((r) => ({ requisitionId: r.id, labFacilityId: r.labFacilityId, lab: labs.find((l) => l.id === r.labFacilityId)?.name ?? "", doctor: doctors.find((d) => d.id === r.orderingStaffId)?.user.displayName ?? "", tests: (r.tests as unknown as Test[]).map((t) => t.name), totalMinor: (r.tests as unknown as Test[]).reduce((n, t) => n + (t.priceMinor ?? 0), 0) })),
    bookings: rows.map((r) => ({ id: r.id, lab: labs.find((l) => l.id === r.labFacilityId)?.name ?? "", tests: (r.tests as unknown as Test[]).map((t) => t.name), slotStart: r.slotStart.toISOString(), homeCollection: r.homeCollection, status: r.status, forDoctorsOrder: !!r.requisitionId, reportReady: withReport.has(r.id), amended: amended.has(r.id) })),
  };
}

/** The signed report of a reported booking, for the person or a proxy with VIEW and LABS (logged in the member's access
 *  log). A short-lived link; never by WhatsApp or SMS. */
export async function myLabReport(userId: string, bookingId: string, memberPersonId?: string | null) {
  const own = await requireOwnedPerson(userId);
  let personId = own;
  let proxy: Awaited<ReturnType<typeof requireProxy>> | null = null;
  if (memberPersonId && memberPersonId !== own) {
    proxy = await requireProxy(userId, memberPersonId, "VIEW");
    if (!proxy.categories.includes("LABS")) throw new NotFoundError();
    personId = memberPersonId;
  }
  const b = await prisma.labBooking.findUnique({ where: { id: bookingId }, select: { id: true, personId: true, status: true } });
  if (!b || b.personId !== personId || b.status !== "REPORTED") throw new NotFoundError();
  const acc = await prisma.labAccession.findUnique({ where: { bookingId: b.id }, select: { documentId: true, patientId: true } });
  const doc = acc?.documentId ? await prisma.clinicalDocument.findUnique({ where: { id: acc.documentId }, select: { id: true, patientId: true, status: true, storageRef: true } }) : null;
  if (!doc || doc.patientId !== acc!.patientId || doc.status !== "CURRENT" || !doc.storageRef) throw new NotFoundError();
  if (proxy) await logProxy(proxy, userId, "DOWNLOAD_LAB_REPORT", { bookingId: b.id });
  await recordAuditEvent("patient.labReportDownloaded", userId, { bookingId: b.id, proxy: !!proxy });
  const { url } = await getStorageAdapter().signedDownloadUrl(doc.storageRef, 300);
  return { downloadUrl: url };
}

export async function cancelLabBooking(userId: string, bookingId: string) {
  const own = await requireOwnedPerson(userId);
  const b = await prisma.labBooking.findUnique({ where: { id: bookingId } });
  if (!b || (b.personId !== own && b.bookedByPersonId !== own)) throw new NotFoundError();
  if (b.status !== "REQUESTED") throw new ConflictError("The lab has already confirmed this booking. Call the lab to cancel.");
  await prisma.$transaction(async (tx) => {
    const r = await tx.labBooking.updateMany({ where: { id: b.id, status: "REQUESTED" }, data: { status: "CANCELLED", addressCipher: null, version: { increment: 1 } } });
    if (r.count !== 1) throw new ConflictError("This booking changed in the meantime.");
    await emitDomainEvent(tx, { type: "LabBookingChanged", aggregateId: b.id, personId: b.personId, actorUserId: userId, payload: { bookingId: b.id, personId: b.personId, labFacilityId: b.labFacilityId, from: "REQUESTED", to: "CANCELLED", homeCollection: b.homeCollection } });
  });
  return { id: b.id, status: "CANCELLED" };
}

// ── The lab's inbox and accepting ───────────────────────────────────────────

/** What waits for the lab: requisitions and bookings, with demographics and tests only. */
export async function labInbox(ctx: LabContext) {
  const [reqs, bookings] = await Promise.all([
    prisma.labRequisition.findMany({ where: { labFacilityId: ctx.facilityId, status: "REQUESTED" }, orderBy: { createdAt: "asc" }, take: 100 }),
    prisma.labBooking.findMany({ where: { labFacilityId: ctx.facilityId, status: "REQUESTED" }, orderBy: { slotStart: "asc" }, take: 100 }),
  ]);
  // A requisition the patient has booked a slot for is accepted through that booking (shown there, with the doctor).
  const linked = new Map(bookings.filter((b) => b.requisitionId).map((b) => [b.requisitionId!, b.id]));
  const linkedReqs = await prisma.labRequisition.findMany({ where: { id: { in: [...linked.keys()] } } });
  const allReqs = [...reqs, ...linkedReqs.filter((r) => !reqs.some((x) => x.id === r.id))];
  const patients = await prisma.patient.findMany({ where: { id: { in: reqs.map((r) => r.patientId) } }, select: { id: true, fullName: true, sex: true, dob: true } });
  const clinics = await prisma.facility.findMany({ where: { id: { in: allReqs.map((r) => r.facilityId) } }, select: { id: true, name: true } });
  const doctors = await prisma.hospitalStaffProfile.findMany({ where: { id: { in: allReqs.map((r) => r.orderingStaffId) } }, select: { id: true, user: { select: { displayName: true } } } });
  const orderedBy = (requisitionId: string | null) => {
    const r = requisitionId ? allReqs.find((x) => x.id === requisitionId) : null;
    return r ? { clinic: clinics.find((c) => c.id === r.facilityId)?.name ?? "", doctor: doctors.find((d) => d.id === r.orderingStaffId)?.user.displayName ?? "" } : null;
  };
  const persons = await prisma.person.findMany({ where: { id: { in: bookings.map((b) => b.personId) } }, select: { id: true, displayName: true, sex: true, dateOfBirth: true } });
  return {
    requisitions: reqs.filter((r) => !linked.has(r.id)).map((r) => {
      const p = patients.find((x) => x.id === r.patientId);
      return { id: r.id, at: r.createdAt.toISOString(), name: p?.fullName ?? "", age: p ? ageInYears(p.dob) : null, sex: p?.sex ?? "", clinic: clinics.find((c) => c.id === r.facilityId)?.name ?? "", doctor: doctors.find((d) => d.id === r.orderingStaffId)?.user.displayName ?? "", tests: (r.tests as unknown as Test[]).map((t) => t.name) };
    }),
    bookings: bookings.map((b) => {
      const p = persons.find((x) => x.id === b.personId);
      return { id: b.id, at: b.createdAt.toISOString(), name: p?.displayName ?? "", age: p?.dateOfBirth ? ageInYears(p.dateOfBirth) : null, sex: p?.sex ?? "", slotStart: b.slotStart.toISOString(), homeCollection: b.homeCollection, pincode: b.pincode, tests: (b.tests as unknown as Test[]).map((t) => t.name), orderedBy: orderedBy(b.requisitionId) };
    }),
  };
}

const short = () => randomBytes(5).toString("hex").toUpperCase();

/** One transaction: the lab's patient record (linked to the Person), the visit, the accession, the orders and specimens. */
async function openAccessionTx(tx: Prisma.TransactionClient, ctx: LabContext, input: { source: "REQUISITION" | "BOOKING" | "WALK_IN"; patient: { fullName: string; sex: string; dob: Date | null; phone: string | null }; personId: string | null; linkMethod: "LAB_ORDER" | "SELF_CREATED"; tests: Test[]; requisitionId?: string; bookingId?: string }) {
  const patient = await tx.patient.create({ data: { uhid: `LAB-${short()}`, facilityId: ctx.facilityId, fullName: input.patient.fullName, sex: input.patient.sex, dob: input.patient.dob, phone: input.patient.phone } });
  if (input.personId) await recordActiveLink(tx, { personId: input.personId, patientId: patient.id, facilityId: ctx.facilityId, method: input.linkMethod, linkedByUserId: ctx.session.userId });
  const enc = await tx.encounter.create({ data: { patientId: patient.id, facilityId: ctx.facilityId, type: "OPD", status: "IN_CONSULTATION", chiefComplaint: "Laboratory tests" } });
  const acc = await tx.labAccession.create({ data: { facilityId: ctx.facilityId, patientId: patient.id, encounterId: enc.id, source: input.source, requisitionId: input.requisitionId, bookingId: input.bookingId, code: `A${short()}`, acceptedByUserId: ctx.session.userId } });
  const cat = await tx.labTestCatalog.findMany({ where: { id: { in: input.tests.map((t) => t.catalogTestId) }, facilityId: ctx.facilityId }, select: { id: true, name: true, category: true, specimenType: true } });
  for (const t of cat) {
    const envelope = await createOrderEnvelope(tx, { facilityId: ctx.facilityId, encounterId: enc.id, patientId: patient.id, orderingStaffId: ctx.staffId, orderType: "LAB" });
    const order = await tx.labOrder.create({ data: { encounterId: enc.id, patientId: patient.id, testName: t.name, category: t.category, orderedByStaffId: ctx.staffId, orderId: envelope.id, catalogTestId: t.id } });
    await syncOrderStatus(tx, "LAB", order.id);
    await accessionSpecimen(tx, { labOrderId: order.id, facilityId: ctx.facilityId, patientId: patient.id, encounterId: enc.id, specimenType: t.specimenType });
    await emitFacilityEvent(tx, { type: "LabOrderPlaced", aggregateId: order.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: enc.id, payload: { labOrderId: order.id, orderId: envelope.id, encounterId: enc.id, patientId: patient.id, priority: "ROUTINE", catalogTestId: t.id } });
  }
  if (cat.length !== input.tests.length) throw new ConflictError("A test is no longer offered. Ask for a new order.");
  await emitFacilityEvent(tx, { type: "LabAccessionCreated", aggregateType: "LAB_ACCESSION", aggregateId: acc.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: enc.id, payload: { facilityId: ctx.facilityId, accessionId: acc.id, patientId: patient.id, source: input.source, tests: cat.length } });
  return acc;
}

export async function acceptRequisition(ctx: LabContext, requisitionId: string) {
  const r = await prisma.labRequisition.findUnique({ where: { id: requisitionId } });
  if (!r || r.labFacilityId !== ctx.facilityId) throw new NotFoundError();
  if (r.status !== "REQUESTED") throw new ConflictError("Already decided.");
  if (await prisma.labBooking.findFirst({ where: { requisitionId: r.id, status: "REQUESTED" }, select: { id: true } })) throw new ConflictError("The patient has booked a time for this order: accept the booking.");
  const p = await prisma.patient.findUniqueOrThrow({ where: { id: r.patientId }, select: { fullName: true, sex: true, dob: true, phone: true } });
  const acc = await prisma.$transaction(async (tx) => {
    const u = await tx.labRequisition.updateMany({ where: { id: r.id, status: "REQUESTED", version: r.version }, data: { status: "ACCEPTED", version: { increment: 1 } } });
    if (u.count !== 1) throw new ConflictError("Already decided.");
    const acc = await openAccessionTx(tx, ctx, { source: "REQUISITION", patient: p, personId: r.personId, linkMethod: "LAB_ORDER", tests: r.tests as unknown as Test[], requisitionId: r.id });
    await tx.labRequisition.update({ where: { id: r.id }, data: { accessionId: acc.id } });
    await emitFacilityEvent(tx, { type: "LabRequisitionChanged", aggregateType: "LAB_REQUISITION", aggregateId: r.id, facilityId: r.facilityId, actorUserId: ctx.session.userId, payload: { requisitionId: r.id, orderingFacilityId: r.facilityId, labFacilityId: r.labFacilityId, from: "REQUESTED", to: "ACCEPTED", tests: (r.tests as unknown as Test[]).length } });
    return acc;
  });
  await recordAuditEvent("lab.accepted", ctx.session.userId, { requisitionId: r.id, accessionId: acc.id }, { facilityId: ctx.facilityId });
  return { accessionId: acc.id, code: acc.code };
}

const DeclineSchema = z.object({ reason: z.enum(["TEST_NOT_AVAILABLE", "OUTSIDE_AREA", "SLOT_FULL", "DUPLICATE", "OTHER"]) }).strict();

export async function declineRequisition(ctx: LabContext, requisitionId: string, body: unknown) {
  const { reason } = parseBody(DeclineSchema, body);
  const r = await prisma.labRequisition.findUnique({ where: { id: requisitionId } });
  if (!r || r.labFacilityId !== ctx.facilityId) throw new NotFoundError();
  await prisma.$transaction(async (tx) => {
    const u = await tx.labRequisition.updateMany({ where: { id: r.id, status: "REQUESTED" }, data: { status: "DECLINED", declineReason: reason, version: { increment: 1 } } });
    if (u.count !== 1) throw new ConflictError("Already decided.");
    await emitFacilityEvent(tx, { type: "LabRequisitionChanged", aggregateType: "LAB_REQUISITION", aggregateId: r.id, facilityId: r.facilityId, actorUserId: ctx.session.userId, payload: { requisitionId: r.id, orderingFacilityId: r.facilityId, labFacilityId: r.labFacilityId, from: "REQUESTED", to: "DECLINED", tests: (r.tests as unknown as Test[]).length } });
  });
  return { id: r.id, status: "DECLINED" };
}

export async function acceptBooking(ctx: LabContext, bookingId: string, body: unknown = {}) {
  const { assignedUserId } = parseBody(z.object({ assignedUserId: Id.optional() }).strict(), body ?? {});
  const b = await prisma.labBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.labFacilityId !== ctx.facilityId) throw new NotFoundError();
  if (b.status !== "REQUESTED") throw new ConflictError("Already decided.");
  if (assignedUserId && !(await prisma.facilityMembership.findFirst({ where: { userId: assignedUserId, facilityId: ctx.facilityId, status: "ACTIVE" }, select: { id: true } }))) throw new NotFoundError();
  const req = b.requisitionId ? await prisma.labRequisition.findUnique({ where: { id: b.requisitionId } }) : null;
  if (b.requisitionId && (!req || req.status !== "REQUESTED")) throw new ConflictError("The doctor's order behind this booking was already decided.");
  const ordered = req ? await prisma.patient.findUniqueOrThrow({ where: { id: req.patientId }, select: { fullName: true, sex: true, dob: true, phone: true } }) : null;
  const person = await prisma.person.findUniqueOrThrow({ where: { id: b.personId }, select: { displayName: true, sex: true, dateOfBirth: true } });
  const phone = await prisma.personContact.findFirst({ where: { personId: b.personId, kind: "PHONE", status: "ACTIVE", verifiedAt: { not: null } }, select: { value: true }, orderBy: { createdAt: "desc" } });
  const acc = await prisma.$transaction(async (tx) => {
    const u = await tx.labBooking.updateMany({ where: { id: b.id, status: "REQUESTED", version: b.version }, data: { status: "ACCEPTED", assignedUserId: b.homeCollection ? (assignedUserId ?? ctx.session.userId) : null, version: { increment: 1 } } });
    if (u.count !== 1) throw new ConflictError("Already decided.");
    const acc = req && ordered
      ? await openAccessionTx(tx, ctx, { source: "REQUISITION", patient: ordered, personId: b.personId, linkMethod: "LAB_ORDER", tests: req.tests as unknown as Test[], requisitionId: req.id, bookingId: b.id })
      : await openAccessionTx(tx, ctx, { source: "BOOKING", patient: { fullName: person.displayName, sex: person.sex ?? "OTHER", dob: person.dateOfBirth, phone: phone?.value ?? null }, personId: b.personId, linkMethod: "SELF_CREATED", tests: b.tests as unknown as Test[], bookingId: b.id });
    await tx.labBooking.update({ where: { id: b.id }, data: { accessionId: acc.id } });
    if (req) {
      const ur = await tx.labRequisition.updateMany({ where: { id: req.id, status: "REQUESTED", version: req.version }, data: { status: "ACCEPTED", accessionId: acc.id, version: { increment: 1 } } });
      if (ur.count !== 1) throw new ConflictError("The doctor's order behind this booking was already decided.");
      await emitFacilityEvent(tx, { type: "LabRequisitionChanged", aggregateType: "LAB_REQUISITION", aggregateId: req.id, facilityId: req.facilityId, actorUserId: ctx.session.userId, payload: { requisitionId: req.id, orderingFacilityId: req.facilityId, labFacilityId: req.labFacilityId, from: "REQUESTED", to: "ACCEPTED", tests: (req.tests as unknown as Test[]).length } });
    }
    await emitDomainEvent(tx, { type: "LabBookingChanged", aggregateId: b.id, personId: b.personId, actorUserId: ctx.session.userId, payload: { bookingId: b.id, personId: b.personId, labFacilityId: b.labFacilityId, from: "REQUESTED", to: "ACCEPTED", homeCollection: b.homeCollection } });
    return acc;
  });
  await recordAuditEvent("lab.accepted", ctx.session.userId, { bookingId: b.id, accessionId: acc.id }, { facilityId: ctx.facilityId });
  return { accessionId: acc.id, code: acc.code };
}

export async function declineBooking(ctx: LabContext, bookingId: string, body: unknown) {
  const { reason } = parseBody(DeclineSchema, body);
  const b = await prisma.labBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.labFacilityId !== ctx.facilityId) throw new NotFoundError();
  await prisma.$transaction(async (tx) => {
    const u = await tx.labBooking.updateMany({ where: { id: b.id, status: "REQUESTED" }, data: { status: "DECLINED", declineReason: reason, addressCipher: null, version: { increment: 1 } } });
    if (u.count !== 1) throw new ConflictError("Already decided.");
    await emitDomainEvent(tx, { type: "LabBookingChanged", aggregateId: b.id, personId: b.personId, actorUserId: ctx.session.userId, payload: { bookingId: b.id, personId: b.personId, labFacilityId: b.labFacilityId, from: "REQUESTED", to: "DECLINED", homeCollection: b.homeCollection } });
  });
  return { id: b.id, status: "DECLINED" };
}

// ── The ordering doctor's critical alerts (the clinic's Today board) ─────────

/** This doctor's unread critical lab alerts at this clinic (last 7 days): no value, a link to the visit. */
export async function clinicLabAlerts(ctx: ClinicContext) {
  const rows = await prisma.notification.findMany({
    where: { facilityId: ctx.facilityId, recipientStaffId: ctx.staffId, type: { in: ["LAB_CRITICAL", "LAB_AMENDED"] }, readAt: null, createdAt: { gte: new Date(appNow().getTime() - 7 * 86_400_000) } },
    orderBy: { createdAt: "desc" }, take: 20, select: { id: true, type: true, title: true, body: true, linkHref: true, createdAt: true },
  });
  return { alerts: rows.map((r) => ({ id: r.id, kind: r.type === "LAB_AMENDED" ? "AMENDED" : "CRITICAL", body: r.body, href: r.linkHref, at: r.createdAt.toISOString() })) };
}

export async function markClinicLabAlertRead(ctx: ClinicContext, id: string) {
  const { markRead } = await import("@/lib/hospital/notifications");
  const n = await prisma.notification.findUnique({ where: { id }, select: { facilityId: true, recipientStaffId: true, sourceType: true, sourceId: true } });
  if (!n || n.facilityId !== ctx.facilityId || n.recipientStaffId !== ctx.staffId) throw new NotFoundError();
  await markRead(ctx.staffId, id);
  // Opening the alert is the doctor's acknowledgement (it stops the 15-minute escalation).
  if (n.sourceType === "LAB_ACCESSION" && n.sourceId) {
    const { acknowledgeCriticalAlert } = await import("@/lib/lab/criticalAlerts");
    await acknowledgeCriticalAlert(ctx, n.sourceId);
  }
  return { id, read: true };
}
