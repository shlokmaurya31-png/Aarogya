import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth/session";
import { requireFacilityStaff } from "@/lib/auth/hospitalRbac";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { parseBody } from "@/lib/clinic/validate";
import { sessionActiveFacilityId } from "@/lib/clinic/context";
import { receiveSpecimen, acceptSpecimen } from "@/lib/hospital/specimenLifecycle";
import { ageInYears } from "@/lib/patient/age";
import { appNow } from "@/lib/time/clock";
import { dayKey } from "@/lib/time/zone";
import { stateFromPincode } from "@/lib/platform/metrics/definitions";
import { labelsPdf } from "./labels";
import { markCollected } from "./results";
import type { LabContext } from "./context";

/**
 * Clinic pilot (d) — collection centres (docs/LAB_DESIGN.md §1, §5). A centre is a COLLECTION_CENTRE facility in the
 * lab's own organisation, with one route to the lab. The lab sends an accession's collection to a centre; the centre's
 * team collects, prints each sample's barcode label, and sends the samples on a dispatch list; the lab receives each
 * sample by scanning its label (or typing its code). Accessions, results and reports stay the lab's: a centre's team
 * sees only what was routed to it, demographics and tests only, until it is dispatched.
 */
const TZ = "Asia/Kolkata";
const short = () => randomBytes(4).toString("hex").toUpperCase();

export type CentreContext = LabContext & { centreFacilityId: string; labFacilityId: string };

/** Every /api/lab/centre route starts here: the session's active centre (else the login's first), and its lab. */
export async function requireCentreStaff(): Promise<CentreContext> {
  const s = await getSession();
  const active = await sessionActiveFacilityId();
  const isCentre = async (id: string | null) => !!id && (await prisma.facility.findUnique({ where: { id }, select: { kind: true } }))?.kind === "COLLECTION_CENTRE";
  const centre = (await isCentre(active)) ? active : s ? await defaultCentreFor(s.userId) : null;
  // Signed out is 401 (the session check), as on every lab route; signed in but at no centre is 404.
  if (!centre) { await requireFacilityStaff("lab:run"); throw new NotFoundError(); }
  const ctx = await requireFacilityStaff("lab:run", centre);
  if (ctx.facilityId !== centre || !ctx.staff) throw new NotFoundError();
  const route = await prisma.labRoute.findUnique({ where: { centreFacilityId: centre } });
  if (!route) throw new NotFoundError();
  return { ...ctx, staffId: ctx.staff.id, centreFacilityId: centre, labFacilityId: route.labFacilityId };
}

export async function defaultCentreFor(userId: string): Promise<string | null> {
  const m = await prisma.facilityMembership.findFirst({ where: { userId, status: "ACTIVE", facility: { kind: "COLLECTION_CENTRE", status: "ACTIVE" } }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], select: { facilityId: true } });
  return m?.facilityId ?? null;
}

// ── The lab's side: its centres ──────────────────────────────────────────────

const CentreSchema = z.object({
  name: z.string().trim().min(2).max(120),
  city: z.string().trim().min(2).max(80),
  pincode: z.string().regex(/^\d{6}$/),
}).strict();

/** The lab's admin adds a collection centre (they join its team as its admin). */
export async function addCollectionCentre(ctx: LabContext, body: unknown) {
  if (!ctx.facilityAdmin) throw new NotFoundError();
  const b = parseBody(CentreSchema, body);
  const lab = await prisma.facility.findUniqueOrThrow({ where: { id: ctx.facilityId }, select: { organizationId: true } });
  const centreId = await prisma.$transaction(async (tx) => {
    const f = await tx.facility.create({ data: { name: b.name, city: b.city, stateName: stateFromPincode(b.pincode), organizationId: lab.organizationId, status: "ACTIVE", kind: "COLLECTION_CENTRE" } });
    await tx.labRoute.create({ data: { centreFacilityId: f.id, labFacilityId: ctx.facilityId, createdByUserId: ctx.session.userId } });
    await tx.facilityMembership.create({ data: { userId: ctx.session.userId, facilityId: f.id, status: "ACTIVE", isAdmin: true, isPrimary: false } });
    await emitFacilityEvent(tx, { type: "LabCentreAdded", aggregateType: "LAB", aggregateId: ctx.facilityId, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { facilityId: ctx.facilityId, centreFacilityId: f.id } });
    return f.id;
  });
  await recordAuditEvent("lab.centreAdded", ctx.session.userId, { centreFacilityId: centreId }, { facilityId: ctx.facilityId });
  return { centreFacilityId: centreId };
}

export async function labCentres(ctx: LabContext) {
  const routes = await prisma.labRoute.findMany({ where: { labFacilityId: ctx.facilityId }, orderBy: { createdAt: "asc" } });
  const fs = await prisma.facility.findMany({ where: { id: { in: routes.map((r) => r.centreFacilityId) } }, select: { id: true, name: true, city: true } });
  return { centres: routes.map((r) => ({ id: r.centreFacilityId, name: fs.find((f) => f.id === r.centreFacilityId)?.name ?? "", city: fs.find((f) => f.id === r.centreFacilityId)?.city ?? "" })) };
}

const StaffSchema = z.object({ email: z.string().trim().toLowerCase().email() }).strict();

/** The lab's admin adds a member of the lab's own team to a centre (a phlebotomist or desk login). */
export async function addCentreStaff(ctx: LabContext, centreFacilityId: string, body: unknown) {
  if (!ctx.facilityAdmin) throw new NotFoundError();
  const { email } = parseBody(StaffSchema, body);
  const route = await prisma.labRoute.findUnique({ where: { centreFacilityId } });
  if (!route || route.labFacilityId !== ctx.facilityId) throw new NotFoundError();
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, role: true } });
  const inLab = user && (await prisma.facilityMembership.findFirst({ where: { userId: user.id, facilityId: ctx.facilityId, status: "ACTIVE" }, select: { id: true } }));
  if (!user || !inLab) throw new BadRequestError("Add them to the lab's team first.");
  const role = user.role as "DOCTOR" | "LAB_TECHNICIAN" | "FRONT_DESK";
  const m = await prisma.$transaction(async (tx) => {
    const existing = await tx.facilityMembership.findUnique({ where: { userId_facilityId: { userId: user.id, facilityId: centreFacilityId } } });
    if (existing?.status === "ACTIVE") throw new ConflictError("Already at this centre.");
    const m = existing
      ? await tx.facilityMembership.update({ where: { id: existing.id }, data: { status: "ACTIVE", isAdmin: false } })
      : await tx.facilityMembership.create({ data: { userId: user.id, facilityId: centreFacilityId, status: "ACTIVE", isAdmin: false, isPrimary: false } });
    await emitFacilityEvent(tx, { type: "LabStaffChanged", aggregateType: "LAB", aggregateId: centreFacilityId, facilityId: centreFacilityId, actorUserId: ctx.session.userId, payload: { facilityId: centreFacilityId, membershipId: m.id, role, to: "ACTIVE" } });
    return m;
  });
  await recordAuditEvent("lab.staffAdded", ctx.session.userId, { membershipId: m.id, role }, { facilityId: centreFacilityId });
  return { membershipId: m.id };
}

/** The lab sends an accession's collection to one of its centres (before anything is collected). */
export async function routeToCentre(ctx: LabContext, accessionId: string, body: unknown) {
  const { centreFacilityId } = parseBody(z.object({ centreFacilityId: z.string().min(1).max(64) }).strict(), body);
  const a = await prisma.labAccession.findUnique({ where: { id: accessionId } });
  if (!a || a.facilityId !== ctx.facilityId) throw new NotFoundError();
  const route = await prisma.labRoute.findUnique({ where: { centreFacilityId } });
  if (!route || route.labFacilityId !== ctx.facilityId) throw new NotFoundError();
  if (a.status !== "OPEN" || (await prisma.specimen.count({ where: { encounterId: a.encounterId, status: { not: "COLLECTION_PENDING" } } }))) throw new ConflictError("Already collected.");
  await prisma.$transaction(async (tx) => {
    const u = await tx.labAccession.updateMany({ where: { id: a.id, version: a.version, status: "OPEN" }, data: { collectionFacilityId: centreFacilityId, version: { increment: 1 } } });
    if (u.count !== 1) throw new ConflictError("This accession changed in the meantime.");
    await emitFacilityEvent(tx, { type: "LabAccessionRouted", aggregateType: "LAB_ACCESSION", aggregateId: a.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: a.encounterId, payload: { facilityId: ctx.facilityId, accessionId: a.id, centreFacilityId } });
  });
  await recordAuditEvent("lab.accessionRouted", ctx.session.userId, { accessionId: a.id, centreFacilityId }, { facilityId: ctx.facilityId });
  return { id: a.id, centreFacilityId };
}

// ── The centre's side ────────────────────────────────────────────────────────

async function centreAccession(cctx: CentreContext, accessionId: string) {
  const a = await prisma.labAccession.findUnique({ where: { id: accessionId } });
  if (!a || a.facilityId !== cctx.labFacilityId || a.collectionFacilityId !== cctx.centreFacilityId) throw new NotFoundError();
  // Once the lab has received it, it is the lab's alone.
  const item = await prisma.sampleDispatchItem.findUnique({ where: { accessionId: a.id } });
  if (item?.receivedAt) throw new NotFoundError();
  return { a, item };
}

/** The centre's queue: what the lab routed here and isn't dispatched yet (demographics and tests only). */
export async function centreQueue(cctx: CentreContext) {
  const open = await prisma.labAccession.findMany({ where: { facilityId: cctx.labFacilityId, collectionFacilityId: cctx.centreFacilityId, status: "OPEN" }, orderBy: { acceptedAt: "asc" }, take: 200 });
  const dispatched = new Set((await prisma.sampleDispatchItem.findMany({ where: { accessionId: { in: open.map((r) => r.id) } }, select: { accessionId: true } })).map((i) => i.accessionId));
  const rows = open.filter((r) => !dispatched.has(r.id));
  const patients = await prisma.patient.findMany({ where: { id: { in: rows.map((r) => r.patientId) } }, select: { id: true, fullName: true, sex: true, dob: true, uhid: true } });
  const specimens = await prisma.specimen.findMany({ where: { encounterId: { in: rows.map((r) => r.encounterId) } }, select: { encounterId: true, status: true, accessionNumber: true, specimenType: true, labOrder: { select: { testName: true } } } });
  return {
    accessions: rows.map((r) => {
      const p = patients.find((x) => x.id === r.patientId);
      const sp = specimens.filter((s) => s.encounterId === r.encounterId);
      return { id: r.id, code: r.code, name: p?.fullName ?? "", uhid: p?.uhid ?? "", age: p ? ageInYears(p.dob) : null, sex: p?.sex ?? "", tests: sp.map((s) => s.labOrder.testName), collected: sp.length > 0 && sp.every((s) => s.status === "COLLECTED"), samples: sp.map((s) => s.accessionNumber) };
    }),
  };
}

export async function centreCollect(cctx: CentreContext, accessionId: string) {
  await centreAccession(cctx, accessionId);
  return markCollected({ ...cctx, facilityId: cctx.labFacilityId, facilityAdmin: false }, accessionId);
}

const DispatchSchema = z.object({ accessionIds: z.array(z.string().min(1).max(64)).min(1).max(200) }).strict();

/** The centre sends collected samples to its lab: one dispatch list (SampleDispatchSent). */
export async function createDispatch(cctx: CentreContext, body: unknown) {
  const { accessionIds } = parseBody(DispatchSchema, body);
  const ids = [...new Set(accessionIds)];
  const rows = await prisma.labAccession.findMany({ where: { id: { in: ids }, facilityId: cctx.labFacilityId, collectionFacilityId: cctx.centreFacilityId, status: "OPEN" } });
  if (rows.length !== ids.length) throw new NotFoundError();
  if (await prisma.sampleDispatchItem.count({ where: { accessionId: { in: ids } } })) throw new ConflictError("Already sent.");
  const notCollected = await prisma.specimen.count({ where: { encounterId: { in: rows.map((r) => r.encounterId) }, status: "COLLECTION_PENDING" } });
  if (notCollected) throw new ConflictError("Collect every sample before sending.");
  const now = appNow();
  const d = await prisma.$transaction(async (tx) => {
    const d = await tx.sampleDispatch.create({ data: { code: `D${dayKey(now, TZ).replace(/-/g, "").slice(2)}-${short()}`, centreFacilityId: cctx.centreFacilityId, labFacilityId: cctx.labFacilityId, sentAt: now, sentByUserId: cctx.session.userId } });
    await tx.sampleDispatchItem.createMany({ data: ids.map((accessionId) => ({ dispatchId: d.id, accessionId })) });
    await emitFacilityEvent(tx, { type: "SampleDispatchSent", aggregateType: "SAMPLE_DISPATCH", aggregateId: d.id, facilityId: cctx.centreFacilityId, actorUserId: cctx.session.userId, payload: { dispatchId: d.id, labFacilityId: cctx.labFacilityId, centreFacilityId: cctx.centreFacilityId, accessions: ids.length } });
    return d;
  });
  await recordAuditEvent("lab.dispatchSent", cctx.session.userId, { dispatchId: d.id, accessions: ids.length }, { facilityId: cctx.centreFacilityId });
  return dispatchList(d.id, { centreFacilityId: cctx.centreFacilityId });
}

/**
 * A dispatch list (for the box, and the lab's receipt screen): each accession's code, its patient's UHID (not their
 * name: the list travels with the samples), its sample codes and tests, and whether the lab has received it.
 */
export async function dispatchList(dispatchId: string, at: { centreFacilityId?: string; labFacilityId?: string }) {
  const d = await prisma.sampleDispatch.findUnique({ where: { id: dispatchId } });
  if (!d || (at.centreFacilityId && d.centreFacilityId !== at.centreFacilityId) || (at.labFacilityId && d.labFacilityId !== at.labFacilityId)) throw new NotFoundError();
  const items = await prisma.sampleDispatchItem.findMany({ where: { dispatchId: d.id } });
  const accs = await prisma.labAccession.findMany({ where: { id: { in: items.map((i) => i.accessionId) } }, select: { id: true, code: true, patientId: true, encounterId: true } });
  const patients = await prisma.patient.findMany({ where: { id: { in: accs.map((a) => a.patientId) } }, select: { id: true, uhid: true } });
  const specimens = await prisma.specimen.findMany({ where: { encounterId: { in: accs.map((a) => a.encounterId) } }, select: { encounterId: true, accessionNumber: true, specimenType: true, labOrder: { select: { testName: true } } } });
  const centre = await prisma.facility.findUnique({ where: { id: d.centreFacilityId }, select: { name: true } });
  return {
    id: d.id, code: d.code, status: d.status, sentAt: d.sentAt.toISOString(), receivedAt: d.receivedAt?.toISOString() ?? null, centre: centre?.name ?? "",
    items: items.map((i) => {
      const a = accs.find((x) => x.id === i.accessionId)!;
      const sp = specimens.filter((s) => s.encounterId === a.encounterId);
      return { accessionId: a.id, code: a.code, uhid: patients.find((p) => p.id === a.patientId)?.uhid ?? "", samples: sp.map((s) => ({ code: s.accessionNumber, sample: s.specimenType, test: s.labOrder.testName })), received: !!i.receivedAt };
    }),
  };
}

export async function centreDispatches(cctx: CentreContext) {
  const rows = await prisma.sampleDispatch.findMany({ where: { centreFacilityId: cctx.centreFacilityId }, orderBy: { sentAt: "desc" }, take: 20 });
  const counts = await prisma.sampleDispatchItem.groupBy({ by: ["dispatchId"], where: { dispatchId: { in: rows.map((r) => r.id) } }, _count: { _all: true } });
  return { dispatches: rows.map((r) => ({ id: r.id, code: r.code, status: r.status, sentAt: r.sentAt.toISOString(), accessions: counts.find((c) => c.dispatchId === r.id)?._count._all ?? 0 })) };
}

// ── The lab's receipt ────────────────────────────────────────────────────────

/** What is on its way to the lab from its centres. */
export async function incomingDispatches(ctx: LabContext) {
  const rows = await prisma.sampleDispatch.findMany({ where: { labFacilityId: ctx.facilityId, status: "SENT" }, orderBy: { sentAt: "asc" }, take: 50 });
  return { dispatches: await Promise.all(rows.map((r) => dispatchList(r.id, { labFacilityId: ctx.facilityId }))) };
}

const ScanSchema = z.object({ code: z.string().trim().min(3).max(40).transform((s) => s.toUpperCase()), via: z.enum(["SCAN", "TYPED"]) }).strict();

/**
 * The lab receives a sample by its label: a sample's code receives that sample; an accession's code receives every
 * collected sample of it. A sample from a centre must have been dispatched. Receipt is COLLECTED → RECEIVED → ACCEPTED,
 * with SampleReceived; the dispatch item is received once all its samples are, and the dispatch once all its items are.
 */
export async function receiveByCode(ctx: LabContext, body: unknown) {
  const { code, via } = parseBody(ScanSchema, body);
  const specimen = await prisma.specimen.findFirst({ where: { accessionNumber: code, facilityId: ctx.facilityId }, select: { id: true, encounterId: true } });
  const a = specimen
    ? await prisma.labAccession.findUnique({ where: { encounterId: specimen.encounterId } })
    : await prisma.labAccession.findUnique({ where: { code } });
  if (!a || a.facilityId !== ctx.facilityId) throw new NotFoundError("No sample with that code at this lab.");
  const item = await prisma.sampleDispatchItem.findUnique({ where: { accessionId: a.id } });
  if (a.collectionFacilityId && !item) throw new ConflictError("The centre hasn't sent this sample yet.");
  const toReceive = await prisma.specimen.findMany({ where: { encounterId: a.encounterId, status: "COLLECTED", ...(specimen ? { id: specimen.id } : {}) }, select: { id: true } });
  if (!toReceive.length) throw new ConflictError("Already received, or not collected yet.");
  const out = await prisma.$transaction(async (tx) => receiveTx(tx, ctx, a, toReceive.map((s) => s.id), via, item?.dispatchId ?? null));
  await recordAuditEvent("lab.sampleReceived", ctx.session.userId, { accessionId: a.id, specimens: toReceive.length, via }, { facilityId: ctx.facilityId });
  return { accessionId: a.id, code: a.code, received: toReceive.length, accessionComplete: out.accessionComplete, dispatchComplete: out.dispatchComplete };
}

/** One transaction: the samples received and accepted, and the dispatch item and dispatch closed when complete. */
export async function receiveTx(tx: Prisma.TransactionClient, ctx: LabContext, a: { id: string; encounterId: string }, specimenIds: string[], via: "SCAN" | "TYPED" | "BENCH", dispatchId: string | null) {
  for (const id of specimenIds) {
    await receiveSpecimen(tx, id, ctx.staffId, ctx.session.userId);
    await acceptSpecimen(tx, id, ctx.staffId);
  }
  await emitFacilityEvent(tx, { type: "SampleReceived", aggregateType: "LAB_ACCESSION", aggregateId: a.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: a.encounterId, payload: { facilityId: ctx.facilityId, accessionId: a.id, specimens: specimenIds.length, via, ...(dispatchId ? { dispatchId } : {}) } });
  const accessionComplete = (await tx.specimen.count({ where: { encounterId: a.encounterId, status: { in: ["COLLECTION_PENDING", "COLLECTED"] } } })) === 0;
  let dispatchComplete = false;
  if (dispatchId && accessionComplete) {
    await tx.sampleDispatchItem.updateMany({ where: { accessionId: a.id, receivedAt: null }, data: { receivedAt: appNow(), receivedByUserId: ctx.session.userId } });
    if ((await tx.sampleDispatchItem.count({ where: { dispatchId, receivedAt: null } })) === 0) {
      const d = await tx.sampleDispatch.findUniqueOrThrow({ where: { id: dispatchId } });
      const u = await tx.sampleDispatch.updateMany({ where: { id: d.id, status: "SENT", version: d.version }, data: { status: "RECEIVED", receivedAt: appNow(), version: { increment: 1 } } });
      if (u.count === 1) {
        dispatchComplete = true;
        const n = await tx.sampleDispatchItem.count({ where: { dispatchId } });
        await emitFacilityEvent(tx, { type: "SampleDispatchReceived", aggregateType: "SAMPLE_DISPATCH", aggregateId: d.id, facilityId: d.labFacilityId, actorUserId: ctx.session.userId, payload: { dispatchId: d.id, labFacilityId: d.labFacilityId, centreFacilityId: d.centreFacilityId, accessions: n } });
      }
    }
  }
  return { accessionComplete, dispatchComplete };
}

// ── Labels ───────────────────────────────────────────────────────────────────

/** Barcode labels for an accession's samples (the lab, or the centre it was routed to before receipt). */
export async function accessionLabels(at: { labFacilityId: string; centreFacilityId?: string; userId: string; auditFacilityId: string }, accessionId: string) {
  const a = await prisma.labAccession.findUnique({ where: { id: accessionId } });
  if (!a || a.facilityId !== at.labFacilityId || (at.centreFacilityId && a.collectionFacilityId !== at.centreFacilityId)) throw new NotFoundError();
  const p = await prisma.patient.findUniqueOrThrow({ where: { id: a.patientId }, select: { uhid: true, fullName: true, dob: true, sex: true } });
  const sp = await prisma.specimen.findMany({ where: { encounterId: a.encounterId }, orderBy: { createdAt: "asc" }, select: { accessionNumber: true, specimenType: true, labOrder: { select: { testName: true } } } });
  if (!sp.length) throw new NotFoundError();
  const pdf = await labelsPdf({ uhid: p.uhid, name: p.fullName, age: ageInYears(p.dob), sex: p.sex }, sp.map((s) => ({ code: s.accessionNumber, sample: s.specimenType, tests: [s.labOrder.testName] })), dayKey(appNow(), TZ));
  await recordAuditEvent("lab.labelsPrinted", at.userId, { accessionId: a.id, labels: sp.length }, { facilityId: at.auditFacilityId });
  return pdf;
}
