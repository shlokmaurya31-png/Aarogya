import { z } from "zod";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { recordStaffAccess } from "@/lib/audit/recordAccess";
import { emitDomainEvent } from "@/lib/events/emit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { parseBody } from "@/lib/clinic/validate";
import { collectSpecimen } from "@/lib/hospital/specimenLifecycle";
import { amendResult, enterResult, verifyResult } from "@/lib/hospital/labResultLifecycle";
import { computeAbnormalFlag, findApplicableReferenceRange } from "@/lib/hospital/labCatalog";
import { queuePersonNotificationTx } from "@/lib/person/notifications";
import { queueForPersonTx } from "@/lib/messaging/queue";
import { generateAndStoreDocument } from "@/lib/documents/service";
import { ageInYears } from "@/lib/patient/age";
import { appNow } from "@/lib/time/clock";
import { proxiesToTell, tellProxiesTx } from "@/lib/household/familyNotices";
import { dayKey } from "@/lib/time/zone";
import { openAddress } from "./address";
import type { LabContext } from "./context";
import type { LabLetterhead } from "./setup";

/**
 * Labs — the bench (docs/LAB_DESIGN.md §4–§8), on the Hospital OS lab lifecycle, unchanged: collection, receipt,
 * entry (flags from the lab's own ranges only, never invented), and a pathologist's verification, which releases the
 * whole accession at once: the results, the requisition REPORTED, the booking REPORTED, the person's notice (with no
 * detail), and for a critical value LabCriticalValueRaised (the ordering doctor's alert, or the person's for a
 * self-requested test). Nothing is released unverified. The lab records its telephone call about a critical value.
 */
const TZ = "Asia/Kolkata";
const Id = z.string().min(1).max(64);

async function accessionAt(ctx: LabContext, accessionId: string) {
  const a = await prisma.labAccession.findUnique({ where: { id: accessionId } });
  if (!a || a.facilityId !== ctx.facilityId) throw new NotFoundError();
  return a;
}

/** Today's work: open accessions (and those released in the last two days), demographics and tests only. */
export async function labWorklist(ctx: LabContext) {
  const since = new Date(appNow().getTime() - 2 * 86_400_000);
  const rows = await prisma.labAccession.findMany({ where: { facilityId: ctx.facilityId, OR: [{ status: "OPEN" }, { releasedAt: { gte: since } }] }, orderBy: { acceptedAt: "desc" }, take: 200 });
  const patients = await prisma.patient.findMany({ where: { id: { in: rows.map((r) => r.patientId) } }, select: { id: true, fullName: true, sex: true, dob: true } });
  const orders = await prisma.labOrder.findMany({ where: { encounterId: { in: rows.map((r) => r.encounterId) } }, select: { encounterId: true, testName: true, status: true } });
  const calls = await prisma.labCriticalCall.findMany({ where: { accessionId: { in: rows.filter((r) => r.critical).map((r) => r.id) }, outcome: "REACHED" }, select: { accessionId: true } });
  return {
    accessions: rows.map((r) => {
      const p = patients.find((x) => x.id === r.patientId);
      return { id: r.id, code: r.code, source: r.source, status: r.status, critical: r.critical, callNeeded: r.critical && !calls.some((c) => c.accessionId === r.id), name: p?.fullName ?? "", age: p ? ageInYears(p.dob) : null, sex: p?.sex ?? "", tests: orders.filter((o) => o.encounterId === r.encounterId).map((o) => ({ name: o.testName, status: o.status })), acceptedAt: r.acceptedAt.toISOString() };
    }).sort((a, b) => Number(b.callNeeded) - Number(a.callNeeded)),
  };
}

/** One accession on the bench: its tests, specimens and current results (a clinical read: logged). */
export async function accessionView(ctx: LabContext, accessionId: string) {
  const a = await accessionAt(ctx, accessionId);
  const p = await prisma.patient.findUniqueOrThrow({ where: { id: a.patientId }, select: { fullName: true, sex: true, dob: true, uhid: true } });
  const orders = await prisma.labOrder.findMany({
    where: { encounterId: a.encounterId }, orderBy: { orderedAt: "asc" },
    select: { id: true, testName: true, status: true, catalogTest: { select: { unit: true, specimenType: true } }, specimens: { select: { id: true, status: true, accessionNumber: true } }, results: { orderBy: { version: "desc" }, select: { id: true, value: true, unit: true, referenceRange: true, abnormalFlag: true, isCritical: true, status: true, isCurrent: true, version: true, amendedReason: true, amendedAt: true } } },
  });
  await recordStaffAccess({ actorUserId: ctx.session.userId, actorRole: ctx.session.role, facilityId: ctx.facilityId, patientId: a.patientId, surface: "CHART" });
  return {
    id: a.id, code: a.code, status: a.status, source: a.source, critical: a.critical, documentId: a.documentId, amendments: a.amendments, collectionFacilityId: a.collectionFacilityId,
    patient: { name: p.fullName, uhid: p.uhid, age: ageInYears(p.dob), sex: p.sex },
    tests: orders.map((o) => ({ orderId: o.id, name: o.testName, status: o.status, unit: o.catalogTest?.unit ?? null, sample: o.catalogTest?.specimenType ?? null, specimens: o.specimens, result: o.results.find((r) => r.isCurrent) ?? null, superseded: o.results.filter((r) => !r.isCurrent).map((r) => ({ id: r.id, value: r.value, version: r.version, status: r.status })) })),
  };
}

// ── Collection ──────────────────────────────────────────────────────────────

/**
 * The phlebotomist's day: their home visits today. The address is opened only here, only for the assigned person,
 * only on the day of the slot (audited), and never copied to the lab's patient record.
 */
export async function myCollectionsToday(ctx: LabContext) {
  const today = dayKey(appNow(), TZ);
  const rows = await prisma.labBooking.findMany({ where: { labFacilityId: ctx.facilityId, assignedUserId: ctx.session.userId, homeCollection: true, status: "ACCEPTED" }, orderBy: { slotStart: "asc" }, take: 50 });
  const todays = rows.filter((r) => dayKey(r.slotStart, TZ) === today);
  const persons = await prisma.person.findMany({ where: { id: { in: todays.map((r) => r.personId) } }, select: { id: true, displayName: true } });
  const out = todays.map((r) => ({ bookingId: r.id, accessionId: r.accessionId, slotStart: r.slotStart.toISOString(), name: persons.find((p) => p.id === r.personId)?.displayName ?? "", pincode: r.pincode, address: r.addressCipher && r.addressKeyVersion ? openAddress(r.id, r.addressCipher, r.addressKeyVersion) : null, tests: (r.tests as unknown as { name: string }[]).map((t) => t.name) }));
  if (out.length) await recordAuditEvent("lab.addressesViewed", ctx.session.userId, { bookings: out.length }, { facilityId: ctx.facilityId });
  return { visits: out };
}

/** The samples were taken (at home, or at the desk): every pending specimen COLLECTED; a home booking COLLECTED. */
export async function markCollected(ctx: LabContext, accessionId: string) {
  const a = await accessionAt(ctx, accessionId);
  const booking = a.bookingId ? await prisma.labBooking.findUnique({ where: { id: a.bookingId } }) : null;
  if (booking?.homeCollection && booking.assignedUserId !== ctx.session.userId && !ctx.facilityAdmin) throw new NotFoundError();
  const specimens = await prisma.specimen.findMany({ where: { encounterId: a.encounterId, status: "COLLECTION_PENDING" }, select: { id: true } });
  if (!specimens.length) throw new ConflictError("Already collected.");
  await prisma.$transaction(async (tx) => {
    for (const s of specimens) await collectSpecimen(tx, s.id, ctx.staffId, undefined, ctx.session.userId);
    if (booking && booking.status === "ACCEPTED") {
      await tx.labBooking.update({ where: { id: booking.id }, data: { status: "COLLECTED", collectedAt: appNow(), addressPurgeAfter: booking.homeCollection ? new Date(appNow().getTime() + 30 * 86_400_000) : null, version: { increment: 1 } } });
      await emitDomainEvent(tx, { type: "LabBookingChanged", aggregateId: booking.id, personId: booking.personId, actorUserId: ctx.session.userId, payload: { bookingId: booking.id, personId: booking.personId, labFacilityId: booking.labFacilityId, from: "ACCEPTED", to: "COLLECTED", homeCollection: booking.homeCollection } });
      if (booking.homeCollection) await emitFacilityEvent(tx, { type: "HomeCollectionChanged", aggregateType: "LAB_BOOKING", aggregateId: booking.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { facilityId: ctx.facilityId, bookingId: booking.id, to: "COLLECTED" } });
    }
  });
  return { collected: specimens.length };
}

const NotCollectedSchema = z.object({ reason: z.enum(["NOT_AT_HOME", "REFUSED", "UNWELL", "ADDRESS_NOT_FOUND", "OTHER"]) }).strict();

export async function markNotCollected(ctx: LabContext, bookingId: string, body: unknown) {
  const { reason } = parseBody(NotCollectedSchema, body);
  const b = await prisma.labBooking.findUnique({ where: { id: bookingId } });
  if (!b || b.labFacilityId !== ctx.facilityId || !b.homeCollection || (b.assignedUserId !== ctx.session.userId && !ctx.facilityAdmin)) throw new NotFoundError();
  await prisma.$transaction(async (tx) => {
    const u = await tx.labBooking.updateMany({ where: { id: b.id, status: "ACCEPTED" }, data: { status: "NOT_COLLECTED", notCollectedReason: reason, addressCipher: null, version: { increment: 1 } } });
    if (u.count !== 1) throw new ConflictError("This visit changed in the meantime.");
    await emitDomainEvent(tx, { type: "LabBookingChanged", aggregateId: b.id, personId: b.personId, actorUserId: ctx.session.userId, payload: { bookingId: b.id, personId: b.personId, labFacilityId: b.labFacilityId, from: "ACCEPTED", to: "NOT_COLLECTED", homeCollection: true } });
    await emitFacilityEvent(tx, { type: "HomeCollectionChanged", aggregateType: "LAB_BOOKING", aggregateId: b.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { facilityId: ctx.facilityId, bookingId: b.id, to: "NOT_COLLECTED" } });
  });
  return { id: b.id, status: "NOT_COLLECTED" };
}

/** Runner sweep: addresses 30 days after collection are deleted (HomeCollectionChanged ADDRESS_PURGED each). */
export async function purgeCollectionAddresses(opts: { now?: Date } = {}) {
  const now = opts.now ?? appNow();
  const due = await prisma.labBooking.findMany({ where: { addressCipher: { not: null }, addressPurgeAfter: { lte: now } }, select: { id: true, labFacilityId: true }, take: 500 });
  for (const b of due) {
    await prisma.$transaction(async (tx) => {
      const u = await tx.labBooking.updateMany({ where: { id: b.id, addressCipher: { not: null } }, data: { addressCipher: null, addressKeyVersion: null } });
      if (u.count === 1) await emitFacilityEvent(tx, { type: "HomeCollectionChanged", aggregateType: "LAB_BOOKING", aggregateId: b.id, facilityId: b.labFacilityId, actorUserId: null, payload: { facilityId: b.labFacilityId, bookingId: b.id, to: "ADDRESS_PURGED" } });
    });
  }
  return { purged: due.length };
}

/**
 * The bench received the samples: COLLECTED → RECEIVED → ACCEPTED (the order is then IN_PROGRESS). A sample collected
 * at a centre is received only once the centre has dispatched it (and closes its dispatch item: clinic pilot (d)).
 */
export async function receiveSamples(ctx: LabContext, accessionId: string) {
  const a = await accessionAt(ctx, accessionId);
  const specimens = await prisma.specimen.findMany({ where: { encounterId: a.encounterId, status: "COLLECTED" }, select: { id: true } });
  if (!specimens.length) throw new ConflictError("Nothing collected to receive.");
  const item = await prisma.sampleDispatchItem.findUnique({ where: { accessionId: a.id } });
  if (a.collectionFacilityId && !item) throw new ConflictError("The centre hasn't sent this sample yet.");
  const { receiveTx } = await import("./centres");
  await prisma.$transaction(async (tx) => receiveTx(tx, ctx, a, specimens.map((s) => s.id), "BENCH", item?.dispatchId ?? null));
  return { received: specimens.length };
}

// ── Entry and release ───────────────────────────────────────────────────────

const EntrySchema = z.object({ values: z.array(z.object({ orderId: Id, value: z.string().trim().min(1).max(40) }).strict()).min(1).max(40) }).strict();

/** The technician enters values. Flags come from the lab's range for the patient's sex and age, or there is none. */
export async function enterLabResults(ctx: LabContext, accessionId: string, body: unknown) {
  const { values } = parseBody(EntrySchema, body);
  const a = await accessionAt(ctx, accessionId);
  if (a.status !== "OPEN") throw new ConflictError("Released: amend a result instead.");
  const p = await prisma.patient.findUniqueOrThrow({ where: { id: a.patientId }, select: { sex: true, dob: true } });
  const sex = p.sex ? p.sex.toLowerCase() : null;
  const age = ageInYears(p.dob);
  const orders = await prisma.labOrder.findMany({ where: { id: { in: values.map((v) => v.orderId) }, encounterId: a.encounterId }, select: { id: true, status: true, catalogTestId: true, catalogTest: { select: { unit: true } }, specimens: { where: { status: "ACCEPTED" }, select: { id: true } } } });
  if (orders.length !== values.length) throw new NotFoundError();
  const prepared: { o: (typeof orders)[number]; v: (typeof values)[number]; num: number | null; critical: boolean; rangeText: string | null }[] = [];
  for (const v of values) {
    const o = orders.find((x) => x.id === v.orderId)!;
    if (o.status !== "IN_PROGRESS") throw new ConflictError("Receive the samples first.");
    const num = /^-?\d+(\.\d+)?$/.test(v.value) ? Number(v.value) : null;
    const range = o.catalogTestId ? await findApplicableReferenceRange(o.catalogTestId, sex, age) : null;
    const flag = num !== null ? computeAbnormalFlag(num, range) : null;
    const rangeText = range && (range.low != null || range.high != null) ? `${range.low ?? ""}–${range.high ?? ""}${range.unit ? ` ${range.unit}` : ""}` : null;
    prepared.push({ o, v, num, critical: flag === "CRITICAL_LOW" || flag === "CRITICAL_HIGH", rangeText });
  }
  await prisma.$transaction(async (tx) => {
    for (const x of prepared) {
      await enterResult(tx, { labOrderId: x.o.id, specimenId: x.o.specimens[0]?.id ?? null, catalogTestId: x.o.catalogTestId, resultType: x.num !== null ? "NUMERIC" : "TEXT", value: x.v.value, unit: x.o.catalogTest?.unit ?? null, numericValue: x.num, referenceRange: x.rangeText, isCritical: x.critical, patientSex: sex, patientAgeYears: age });
    }
  });
  return accessionView(ctx, accessionId);
}

/**
 * A pathologist verifies the whole accession, which releases it (one transaction): every result VERIFIED
 * (LabResultReleased each), the accession RELEASED (LabReportReleased), the requisition or booking REPORTED with its
 * event, the person's notice (no detail; WhatsApp/SMS only if they opted in), and LabCriticalValueRaised for a
 * critical value. Then the signed report PDF is made and attached.
 */
export async function releaseAccession(ctx: LabContext, accessionId: string) {
  const a = await accessionAt(ctx, accessionId);
  if (a.status !== "OPEN") throw new ConflictError("Already released.");
  const orders = await prisma.labOrder.findMany({ where: { encounterId: a.encounterId }, select: { id: true, testName: true, results: { where: { isCurrent: true }, select: { id: true, status: true, isCritical: true, value: true, unit: true, referenceRange: true, abnormalFlag: true } } } });
  if (orders.some((o) => !o.results.length)) throw new BadRequestError("Every test needs a result before release.");
  const results = orders.flatMap((o) => o.results.map((r) => ({ ...r, test: o.testName })));
  const critical = results.some((r) => r.isCritical);
  const link = await prisma.personPatientLink.findFirst({ where: { patientId: a.patientId, status: "ACTIVE" }, select: { personId: true } });
  const req = a.requisitionId ? await prisma.labRequisition.findUnique({ where: { id: a.requisitionId } }) : null;
  const booking = a.bookingId ? await prisma.labBooking.findUnique({ where: { id: a.bookingId } }) : null;
  const proxies = link ? await proxiesToTell(link.personId, "LABS") : [];
  await prisma.$transaction(async (tx) => {
    const u = await tx.labAccession.updateMany({ where: { id: a.id, status: "OPEN", version: a.version }, data: { status: "RELEASED", critical, releasedAt: appNow(), version: { increment: 1 } } });
    if (u.count !== 1) throw new ConflictError("Already released.");
    for (const r of results) if (r.status === "ENTERED") await verifyResult(tx, r.id, ctx.staffId, ctx.session.userId);
    await emitFacilityEvent(tx, { type: "LabReportReleased", aggregateType: "LAB_ACCESSION", aggregateId: a.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: a.encounterId, payload: { facilityId: ctx.facilityId, accessionId: a.id, patientId: a.patientId, results: results.length, critical } });
    if (req) {
      await tx.labRequisition.update({ where: { id: req.id }, data: { status: "REPORTED", version: { increment: 1 } } });
      await emitFacilityEvent(tx, { type: "LabRequisitionChanged", aggregateType: "LAB_REQUISITION", aggregateId: req.id, facilityId: req.facilityId, actorUserId: ctx.session.userId, payload: { requisitionId: req.id, orderingFacilityId: req.facilityId, labFacilityId: req.labFacilityId, from: "ACCEPTED", to: "REPORTED", tests: orders.length } });
    }
    if (booking) {
      await tx.labBooking.update({ where: { id: booking.id }, data: { status: "REPORTED", version: { increment: 1 } } });
      await emitDomainEvent(tx, { type: "LabBookingChanged", aggregateId: booking.id, personId: booking.personId, actorUserId: ctx.session.userId, payload: { bookingId: booking.id, personId: booking.personId, labFacilityId: booking.labFacilityId, from: booking.status, to: "REPORTED", homeCollection: booking.homeCollection } });
    }
    if (link) {
      await queuePersonNotificationTx(tx, { personId: link.personId, kind: "LAB_REPORT_READY", dedupeKey: `LAB_REPORT_READY:${a.id}` });
      await queueForPersonTx(tx, { personId: link.personId, template: "LAB_REPORT_READY" });
      // Clinic pilot (c): each proxy with VIEW and LABS for this person is told too (no name, no detail).
      await tellProxiesTx(tx, proxies, `LAB:${a.id}`);
    }
    if (critical) {
      await emitFacilityEvent(tx, { type: "LabCriticalValueRaised", aggregateType: "LAB_ACCESSION", aggregateId: a.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: a.encounterId, payload: { facilityId: ctx.facilityId, accessionId: a.id, ...(req ? { requisitionId: req.id } : {}), ...(booking ? { bookingId: booking.id } : {}) } });
      // A self-requested test: the person is told, in plain words, to see a doctor today (never the value).
      if (!req && link) await queuePersonNotificationTx(tx, { personId: link.personId, kind: "LAB_CRITICAL", dedupeKey: `LAB_CRITICAL:${a.id}` });
    }
  });
  await recordAuditEvent("lab.released", ctx.session.userId, { accessionId: a.id, results: results.length, critical }, { facilityId: ctx.facilityId });

  // The signed report (its own DocumentGenerated); a failure here leaves the released results in place.
  const doc = await reportDocument(ctx, a.id);
  return { id: a.id, status: "RELEASED", critical, documentId: doc.clinicalDocumentId, downloadUrl: doc.downloadUrl };
}

/**
 * The signed report PDF from the current results, attached to the accession. An amended report is titled and marked
 * AMENDED: each amended result flagged, with its reason and the value it superseded (the earlier PDF stays stored).
 */
async function reportDocument(ctx: LabContext, accessionId: string) {
  const a = await prisma.labAccession.findUniqueOrThrow({ where: { id: accessionId } });
  const [p, settings, orders] = await Promise.all([
    prisma.patient.findUniqueOrThrow({ where: { id: a.patientId }, select: { fullName: true, uhid: true, sex: true, dob: true } }),
    prisma.labSettings.findUniqueOrThrow({ where: { facilityId: ctx.facilityId } }),
    prisma.labOrder.findMany({ where: { encounterId: a.encounterId }, orderBy: { orderedAt: "asc" }, select: { testName: true, results: { where: { isCurrent: true }, select: { value: true, unit: true, referenceRange: true, abnormalFlag: true, status: true, amendedReason: true, previousVersionId: true } } } }),
  ]);
  const results = orders.flatMap((o) => o.results.map((r) => ({ ...r, test: o.testName })));
  const prev = await prisma.labResult.findMany({ where: { id: { in: results.map((r) => r.previousVersionId).filter((x): x is string => !!x) } }, select: { id: true, value: true } });
  const lh = settings.letterhead as unknown as LabLetterhead;
  const amended = a.amendments > 0;
  const doc = await generateAndStoreDocument(
    {
      type: "lab-report",
      patient: { name: p.fullName, uhid: p.uhid, ageSex: `${ageInYears(p.dob) ?? "?"} y / ${p.sex.charAt(0)}` },
      panel: `${a.source === "REQUISITION" ? "Ordered by a doctor" : a.source === "BOOKING" ? "Self-requested" : "Walk-in"} · ${a.code}`,
      results: results.map((r) => ({ analyte: r.test, value: r.value, unit: r.unit ?? "", range: r.referenceRange ?? "as configured by the lab", ...(r.status === "AMENDED" ? { flag: ["AMENDED", r.abnormalFlag?.replace("_", " ").toLowerCase()].filter(Boolean).join(" · ") } : r.abnormalFlag ? { flag: r.abnormalFlag.replace("_", " ").toLowerCase() } : {}) })),
      ...(amended ? { amendments: results.filter((r) => r.status === "AMENDED").map((r) => ({ analyte: r.test, was: prev.find((x) => x.id === r.previousVersionId)?.value ?? "", reason: r.amendedReason ?? "" })) } : {}),
      verifiedBy: `${settings.pathologistName}, ${settings.pathologistRegistration}`,
    },
    {
      facilityId: ctx.facilityId, issuedByUserId: ctx.session.userId, patientId: a.patientId, encounterId: a.encounterId,
      letterhead: { facilityName: lh.name, addressLines: lh.addressLines, ...(lh.phone ? { contactLine: `Phone ${lh.phone}${lh.nablNumber ? ` · NABL ${lh.nablNumber}` : ""}` } : lh.nablNumber ? { contactLine: `NABL ${lh.nablNumber}` } : {}), authorName: settings.pathologistName, authorRegistration: settings.pathologistRegistration },
    },
  );
  await prisma.labAccession.update({ where: { id: a.id }, data: { documentId: doc.clinicalDocumentId } });
  return doc;
}

const AmendSchema = z.object({ orderId: Id, value: z.string().trim().min(1).max(40), reason: z.string().trim().min(5).max(300) }).strict();

/**
 * Clinic pilot (d) — a pathologist amends a released result (docs/LAB_DESIGN.md §7): never in place. A new version
 * (AMENDED, with the reason) becomes current and the original is kept, SUPERSEDED, still readable. One transaction:
 * LabReportAmended, the accession's amendment count, the patient's notice and message (no detail), each proxy with
 * VIEW and LABS, the ordering doctor's in-app notice, and — if the new value is critical and the report wasn't —
 * LabCriticalValueRaised (the critical-alert path). Then a new report PDF, labelled AMENDED, replaces the current one
 * (the earlier PDF stays stored).
 */
export async function amendLabResult(ctx: LabContext, accessionId: string, body: unknown) {
  const b = parseBody(AmendSchema, body);
  const a = await accessionAt(ctx, accessionId);
  if (a.status !== "RELEASED") throw new ConflictError("Not released yet: change the entry instead.");
  const order = await prisma.labOrder.findFirst({ where: { id: b.orderId, encounterId: a.encounterId }, select: { id: true, catalogTestId: true, results: { where: { isCurrent: true }, select: { id: true, value: true } } } });
  const current = order?.results[0];
  if (!order || !current) throw new NotFoundError();
  if (current.value === b.value) throw new BadRequestError("That is the value already reported.");
  const p = await prisma.patient.findUniqueOrThrow({ where: { id: a.patientId }, select: { sex: true, dob: true } });
  const num = /^-?\d+(\.\d+)?$/.test(b.value) ? Number(b.value) : null;
  const range = order.catalogTestId ? await findApplicableReferenceRange(order.catalogTestId, p.sex ? p.sex.toLowerCase() : null, ageInYears(p.dob)) : null;
  const flag = num !== null ? computeAbnormalFlag(num, range) : null;
  const isCritical = flag === "CRITICAL_LOW" || flag === "CRITICAL_HIGH";
  const link = await prisma.personPatientLink.findFirst({ where: { patientId: a.patientId, status: "ACTIVE" }, select: { personId: true } });
  const req = a.requisitionId ? await prisma.labRequisition.findUnique({ where: { id: a.requisitionId }, select: { id: true, facilityId: true, orderingStaffId: true, encounterId: true } }) : null;
  const proxies = link ? await proxiesToTell(link.personId, "LABS") : [];
  const lab = await prisma.facility.findUniqueOrThrow({ where: { id: ctx.facilityId }, select: { name: true } });
  const out = await prisma.$transaction(async (tx) => {
    const u = await tx.labAccession.updateMany({ where: { id: a.id, version: a.version, status: "RELEASED" }, data: { amendments: { increment: 1 }, amendedAt: appNow(), ...(isCritical ? { critical: true } : {}), version: { increment: 1 } } });
    if (u.count !== 1) throw new ConflictError("This report changed in the meantime.");
    const { amended } = await amendResult(tx, current.id, { value: b.value, numericValue: num, isCritical, reason: b.reason, amendedByStaffId: ctx.staffId }, ctx.session.userId);
    if (flag !== amended.abnormalFlag) await tx.labResult.update({ where: { id: amended.id }, data: { abnormalFlag: flag ?? null } });
    const n = a.amendments + 1;
    await emitFacilityEvent(tx, { type: "LabReportAmended", aggregateType: "LAB_ACCESSION", aggregateId: a.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: a.encounterId, payload: { facilityId: ctx.facilityId, accessionId: a.id, patientId: a.patientId, resultId: amended.id, supersedesId: current.id, version: amended.version, amendments: n, critical: isCritical } });
    if (link) {
      await queuePersonNotificationTx(tx, { personId: link.personId, kind: "LAB_REPORT_AMENDED", dedupeKey: `LAB_REPORT_AMENDED:${a.id}:${n}` });
      await queueForPersonTx(tx, { personId: link.personId, template: "LAB_REPORT_AMENDED" });
      await tellProxiesTx(tx, proxies, `LAB:${a.id}:AMENDED:${n}`);
    }
    if (req) {
      await tx.notification.create({
        data: {
          facilityId: req.facilityId, recipientStaffId: req.orderingStaffId, type: "LAB_AMENDED", category: "CLINICAL", priority: isCritical ? "CRITICAL" : "URGENT", title: "Lab report amended",
          body: `${lab.name} amended a released report. Open the visit to see the amended result; the earlier one is kept.`,
          linkHref: req.encounterId ? `/clinic/visit/${req.encounterId}` : null, patientId: a.patientId, encounterId: req.encounterId, sourceType: "LAB_AMENDMENT", sourceId: a.id,
        },
      });
    }
    if (isCritical && !a.critical) {
      await emitFacilityEvent(tx, { type: "LabCriticalValueRaised", aggregateType: "LAB_ACCESSION", aggregateId: a.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: a.encounterId, payload: { facilityId: ctx.facilityId, accessionId: a.id, ...(req ? { requisitionId: req.id } : {}), ...(a.bookingId ? { bookingId: a.bookingId } : {}) } });
      if (!req && link) await queuePersonNotificationTx(tx, { personId: link.personId, kind: "LAB_CRITICAL", dedupeKey: `LAB_CRITICAL:${a.id}` });
    }
    return { amendedId: amended.id, version: amended.version, n };
  });
  await recordAuditEvent("lab.resultAmended", ctx.session.userId, { accessionId: a.id, resultId: out.amendedId, supersedesId: current.id, version: out.version }, { facilityId: ctx.facilityId, patientId: a.patientId });
  const doc = await reportDocument(ctx, a.id);
  return { id: a.id, resultId: out.amendedId, version: out.version, amendments: out.n, critical: isCritical, documentId: doc.clinicalDocumentId };
}

const CallSchema = z.object({ party: z.enum(["DOCTOR", "PATIENT"]), outcome: z.enum(["REACHED", "NOT_REACHED"]) }).strict();

/** The lab records its call about a critical value (and, if it couldn't reach them, records the retry too). */
export async function recordCriticalCall(ctx: LabContext, accessionId: string, body: unknown) {
  const b = parseBody(CallSchema, body);
  const a = await accessionAt(ctx, accessionId);
  if (!a.critical) throw new ConflictError("This report has no critical value.");
  const call = await prisma.$transaction(async (tx) => {
    const c = await tx.labCriticalCall.create({ data: { facilityId: ctx.facilityId, accessionId: a.id, party: b.party, outcome: b.outcome, recordedByUserId: ctx.session.userId } });
    await emitFacilityEvent(tx, { type: "LabCriticalCallRecorded", aggregateType: "LAB_ACCESSION", aggregateId: a.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { facilityId: ctx.facilityId, accessionId: a.id, party: b.party, outcome: b.outcome } });
    return c;
  });
  return { id: call.id, minutesAfterRelease: a.releasedAt ? Math.round((call.createdAt.getTime() - a.releasedAt.getTime()) / 60_000) : null };
}

/** A released report's PDF for the lab (reprint). */
export async function labReportPdf(ctx: LabContext, accessionId: string) {
  const a = await accessionAt(ctx, accessionId);
  if (!a.documentId) throw new NotFoundError();
  const d = await prisma.clinicalDocument.findUniqueOrThrow({ where: { id: a.documentId }, select: { storageRef: true } });
  const { getStorageAdapter } = await import("@/lib/storage");
  return { downloadUrl: (await getStorageAdapter().signedDownloadUrl(d.storageRef!, 300)).url };
}

/** Why labs join: orders through Aarogya by source and referring clinic, their value, turnaround, critical calls on time. */
export async function labDashboard(ctx: LabContext, days = 30) {
  const since = new Date(appNow().getTime() - days * 86_400_000);
  const acc = await prisma.labAccession.findMany({ where: { facilityId: ctx.facilityId, acceptedAt: { gte: since } }, select: { id: true, source: true, requisitionId: true, acceptedAt: true, releasedAt: true, critical: true } });
  const reqs = await prisma.labRequisition.findMany({ where: { id: { in: acc.map((a) => a.requisitionId).filter((x): x is string => !!x) } }, select: { facilityId: true } });
  const clinics = await prisma.facility.findMany({ where: { id: { in: [...new Set(reqs.map((r) => r.facilityId))] } }, select: { id: true, name: true } });
  const byClinic = new Map<string, number>();
  for (const r of reqs) byClinic.set(r.facilityId, (byClinic.get(r.facilityId) ?? 0) + 1);
  const tat = acc.filter((a) => a.releasedAt).map((a) => (a.releasedAt!.getTime() - a.acceptedAt.getTime()) / 3_600_000).sort((x, y) => x - y);
  const calls = await prisma.labCriticalCall.findMany({ where: { facilityId: ctx.facilityId, accessionId: { in: acc.filter((a) => a.critical).map((a) => a.id) }, outcome: "REACHED" }, select: { accessionId: true, createdAt: true } });
  const onTime = acc.filter((a) => a.critical && a.releasedAt).filter((a) => calls.some((c) => c.accessionId === a.id && c.createdAt.getTime() - a.releasedAt!.getTime() <= 30 * 60_000)).length;
  // Value at the lab's own prices when ordered (the tests on each requisition or booking); receipts are the lab's own.
  const sources = [
    ...(await prisma.labRequisition.findMany({ where: { accessionId: { in: acc.map((a) => a.id) } }, select: { tests: true } })),
    ...(await prisma.labBooking.findMany({ where: { accessionId: { in: acc.map((a) => a.id) } }, select: { tests: true } })),
  ];
  const valueMinor = sources.reduce((s, r) => s + (r.tests as unknown as { priceMinor: number | null }[]).reduce((t, x) => t + (x.priceMinor ?? 0), 0), 0);
  return {
    days,
    orders: { total: acc.length, doctor: acc.filter((a) => a.source === "REQUISITION").length, booking: acc.filter((a) => a.source === "BOOKING").length, walkIn: acc.filter((a) => a.source === "WALK_IN").length },
    byClinic: [...byClinic.entries()].map(([id, n]) => ({ clinic: clinics.find((c) => c.id === id)?.name ?? "", orders: n })).sort((a, b) => b.orders - a.orders),
    turnaroundHours: tat.length ? { median: Math.round(tat[Math.floor(tat.length / 2)] * 10) / 10 } : null,
    critical: { total: acc.filter((a) => a.critical).length, calledOnTime: onTime },
    valueMinor,
  };
}
