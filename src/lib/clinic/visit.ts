import { doseWithStrength, noStrength } from "@/lib/medicines/doseText";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { openEncounter } from "@/lib/hospital/encounter";
import { transitionEncounter } from "@/lib/hospital/encounterStateMachine";
import { recordVitals, recordDiagnosis } from "@/lib/hospital/clinicalRecords";
import { createNote } from "@/lib/hospital/clinicalNote";
import { recordStaffAccess } from "@/lib/audit/recordAccess";
import { viewSharedRecord } from "@/lib/sharing/view";
import { ageInYears } from "@/lib/patient/age";
import { addDays, parseDayKey } from "@/lib/time/zone";
import { parseBody } from "./validate";
import { clinicToday } from "./queue";
import { hasEarlierPrescription } from "./prescriptions";
import type { ClinicContext } from "./context";

/**
 * Clinic first — the consultation (docs/CLINIC_DESIGN.md §2, §5).
 *
 * A visit is a Hospital OS OPD encounter (REGISTERED → IN_CONSULTATION → DISCHARGED) at the clinic, written through the Hospital OS's own services (vitals,
 * signed note, diagnoses, medication orders), each with its own event: nothing is a clinic-only copy, so the clinic can
 * later become a Hospital OS facility with no data moved (docs/PROVIDER_MODEL_DESIGN.md §5).
 *
 * What the doctor sees:
 *   - the clinic's OWN record of the patient (its visits, diagnoses, prescriptions, allergies): their facility's data;
 *   - anything else only through a live share the patient gave THIS doctor at THIS clinic, resolved on every read
 *     (viewSharedRecord: categories, period, sensitive opt-ins) and written to the person's access log.
 * No share: no history (decided Q1). Every open of the visit is a staff record read (RecordAccessLog, CHART).
 */

async function encounterAt(ctx: ClinicContext, encounterId: string) {
  const e = await prisma.encounter.findUnique({ where: { id: encounterId }, select: { id: true, facilityId: true, patientId: true, status: true, type: true } });
  if (!e || e.facilityId !== ctx.facilityId || e.type !== "OPD") throw new NotFoundError();
  return e;
}

const StartSchema = z.object({ tokenId: z.string().min(1).max(64) }).strict();

/** The doctor starts the visit for a token: an OPD encounter (or the one already open), in consultation. */
export async function startVisit(ctx: ClinicContext, body: unknown) {
  const { tokenId } = parseBody(StartSchema, body);
  const t = await prisma.clinicToken.findUnique({ where: { id: tokenId } });
  if (!t || t.facilityId !== ctx.facilityId) throw new NotFoundError();
  const q = await prisma.queueEntry.findUniqueOrThrow({ where: { id: t.queueEntryId }, select: { id: true, encounterId: true, status: true } });
  if (q.status === "CANCELLED" || q.status === "SKIPPED") throw new ConflictError("This token was cancelled or skipped.");
  let encounterId = q.encounterId;
  if (!encounterId) {
    const enc = await openEncounter({ facilityId: ctx.facilityId, patientId: t.patientId, type: "OPD", byUserId: ctx.session.userId });
    encounterId = enc.id;
    await prisma.queueEntry.updateMany({ where: { id: q.id, encounterId: null }, data: { encounterId } });
    await prisma.encounter.update({ where: { id: encounterId }, data: { attendingStaffId: ctx.staffId } });
  }
  const enc = await prisma.encounter.findUniqueOrThrow({ where: { id: encounterId }, select: { status: true } });
  if (enc.status === "REGISTERED" || enc.status === "TRIAGED") await transitionEncounter(encounterId, "IN_CONSULTATION", { byUserId: ctx.session.userId });
  if (q.status === "WAITING" || q.status === "CALLED") {
    await prisma.$transaction(async (tx) => {
      const r = await tx.queueEntry.updateMany({ where: { id: q.id, status: q.status }, data: { status: "IN_SERVICE", startedAt: new Date(), practitionerStaffId: ctx.staffId } });
      if (r.count === 1) {
        await emitFacilityEvent(tx, { type: "ClinicQueueChanged", aggregateType: "CLINIC_TOKEN", aggregateId: t.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { ticketId: t.id, queueEntryId: q.id, from: q.status, to: "IN_SERVICE" } });
      }
    });
  }
  return { encounterId, patientId: t.patientId };
}

/** The live share this doctor holds for this patient at this clinic, if any (newest first). */
async function liveShareRef(ctx: ClinicContext, patientId: string): Promise<string | null> {
  const link = await prisma.personPatientLink.findFirst({ where: { patientId, facilityId: ctx.facilityId, status: "ACTIVE" }, select: { personId: true } });
  if (!link) return null;
  const share = await prisma.recordShare.findFirst({
    where: { personId: link.personId, status: "ACTIVE", recipientUserId: ctx.session.userId, recipientFacilityId: ctx.facilityId, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" }, select: { id: true },
  });
  return share?.id ?? null;
}

/** The visit screen's data. A staff record read (logged); the shared part only through the share. */
export async function visitView(ctx: ClinicContext, encounterId: string) {
  const e = await encounterAt(ctx, encounterId);
  await recordStaffAccess({ actorUserId: ctx.session.userId, actorRole: ctx.session.role, facilityId: ctx.facilityId, patientId: e.patientId, surface: "CHART" });
  const [patient, link, allergies, vitals, notes, diagnoses, meds, pastVisits, followUp, openRequest] = await Promise.all([
    prisma.patient.findUniqueOrThrow({ where: { id: e.patientId }, select: { id: true, fullName: true, sex: true, dob: true, uhid: true } }),
    prisma.personPatientLink.findFirst({ where: { patientId: e.patientId, facilityId: ctx.facilityId, status: "ACTIVE" }, select: { personId: true } }),
    prisma.allergy.findMany({ where: { patientId: e.patientId, status: "ACTIVE" }, select: { id: true, substance: true, severity: true } }),
    prisma.vital.findMany({ where: { encounterId: e.id }, orderBy: { recordedAt: "desc" }, take: 1 }),
    prisma.clinicalNote.findMany({ where: { encounterId: e.id, status: "SIGNED" }, orderBy: { createdAt: "desc" }, take: 3, select: { id: true, content: true, createdAt: true } }),
    prisma.diagnosis.findMany({ where: { encounterId: e.id }, select: { id: true, diagnosis: true, type: true } }),
    prisma.medicationOrder.findMany({ where: { encounterId: e.id, status: { notIn: ["CANCELLED"] } }, orderBy: { orderedAt: "asc" }, select: { id: true, drugName: true, genericName: true, dose: true, frequency: true, durationDays: true, timing: true, specialInstructions: true } }),
    prisma.encounter.findMany({
      where: { facilityId: ctx.facilityId, patientId: e.patientId, id: { not: e.id }, type: "OPD" }, orderBy: { registeredAt: "desc" }, take: 5,
      select: { id: true, registeredAt: true, diagnoses: { select: { diagnosis: true } }, medicationOrders: { select: { drugName: true, genericName: true, strength: true, dose: true, frequency: true, durationDays: true } } },
    }),
    prisma.followUp.findFirst({ where: { encounterId: e.id, status: "DUE" }, select: { dueOn: true } }),
    prisma.accessRequest.findFirst({ where: { patientId: e.patientId, requesterUserId: ctx.session.userId, status: "REQUESTED" }, select: { id: true, expiresAt: true } }),
  ]);
  const [shareRef, canRepeat] = await Promise.all([liveShareRef(ctx, e.patientId), hasEarlierPrescription(ctx, e)]);
  let shared: unknown = null;
  if (shareRef) {
    try {
      shared = (await viewSharedRecord({ userId: ctx.session.userId, facilityId: ctx.facilityId, role: ctx.session.role }, shareRef, "CONSULT_VIEW")).history;
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
    }
  }
  return {
    encounterId: e.id, status: e.status,
    patient: { id: patient.id, name: patient.fullName, sex: patient.sex, age: ageInYears(patient.dob), uhid: patient.uhid, linked: Boolean(link) },
    allergies, vitals: vitals[0] ?? null, notes, diagnoses, prescription: meds, canRepeat, followUpOn: followUp?.dueOn ?? null,
    pastVisits: pastVisits.map((v) => ({ id: v.id, at: v.registeredAt, diagnoses: v.diagnoses.map((d) => d.diagnosis), medicines: v.medicationOrders.map(({ strength, ...m }) => ({ ...m, dose: doseWithStrength({ dose: m.dose, strength }), noStrength: noStrength({ ...m, strength }) })) })),
    shared, consent: shared ? "SHARED" : openRequest ? "REQUESTED" : link ? "NONE" : "NOT_LINKED",
  };
}

const SaveSchema = z.object({
  vitals: z.object({
    sbp: z.number().int().min(40).max(300).optional(), dbp: z.number().int().min(20).max(200).optional(), hr: z.number().int().min(20).max(250).optional(),
    tempC: z.number().min(30).max(45).optional(), spo2: z.number().int().min(50).max(100).optional(), rr: z.number().int().min(4).max(80).optional(),
  }).strict().optional(),
  note: z.string().trim().min(1).max(2000).optional(),
  diagnoses: z.array(z.string().trim().min(2).max(200)).max(5).optional(),
}).strict();

/** Vitals, a short signed note, diagnoses: each through its Hospital OS service, each with its event. */
export async function saveVisit(ctx: ClinicContext, encounterId: string, body: unknown) {
  const b = parseBody(SaveSchema, body);
  const e = await encounterAt(ctx, encounterId);
  if (e.status === "CLOSED" || e.status === "DISCHARGED" || e.status === "CANCELLED") throw new ConflictError("This visit is finished.");
  const out = { vitals: false, note: false, diagnoses: 0 };
  if (b.vitals && Object.keys(b.vitals).length) {
    await recordVitals({ encounterId: e.id, facilityId: ctx.facilityId, staffId: ctx.staffId, vitals: b.vitals, byUserId: ctx.session.userId });
    out.vitals = true;
  }
  if (b.note) {
    await createNote({ encounterId: e.id, authorStaffId: ctx.staffId, authorRole: ctx.session.role, type: "OPD_CONSULTATION", content: { text: b.note }, sign: true, byUserId: ctx.session.userId });
    out.note = true;
  }
  for (const d of b.diagnoses ?? []) {
    await recordDiagnosis({ encounterId: e.id, facilityId: ctx.facilityId, staffId: ctx.staffId, diagnosis: d, type: out.diagnoses === 0 ? "PRIMARY" : "SECONDARY", byUserId: ctx.session.userId });
    out.diagnoses += 1;
  }
  return out;
}

const FinishSchema = z.object({
  followUpOn: z.string().optional(),
  followUpInDays: z.number().int().min(1).max(365).optional(),
}).strict();

/** Finish the visit: the follow-up (if any), the queue done, the encounter closed, ClinicVisitFinished. */
export async function finishVisit(ctx: ClinicContext, encounterId: string, body: unknown) {
  const b = parseBody(FinishSchema, body);
  const e = await encounterAt(ctx, encounterId);
  if (e.status === "CLOSED" || e.status === "DISCHARGED" || e.status === "CANCELLED") throw new ConflictError("This visit is already finished.");
  const today = await clinicToday(ctx.facilityId);
  let dueOn: string | null = null;
  if (b.followUpOn) {
    dueOn = parseDayKey(b.followUpOn);
    if (!dueOn || dueOn <= today) throw new BadRequestError("The follow-up must be a later day.");
  } else if (b.followUpInDays) dueOn = addDays(today, b.followUpInDays);
  const [lines, labTests, vitals, diagnoses] = await Promise.all([
    prisma.medicationOrder.count({ where: { encounterId: e.id, status: { not: "CANCELLED" } } }),
    prisma.labOrder.count({ where: { encounterId: e.id } }),
    prisma.vital.count({ where: { encounterId: e.id } }),
    prisma.diagnosis.count({ where: { encounterId: e.id } }),
  ]);
  await prisma.$transaction(async (tx) => {
    if (dueOn) {
      const f = await tx.followUp.create({ data: { facilityId: ctx.facilityId, patientId: e.patientId, encounterId: e.id, dueOn, createdByUserId: ctx.session.userId } });
      await emitFacilityEvent(tx, { type: "FollowUpChanged", aggregateType: "FOLLOW_UP", aggregateId: f.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: e.id, payload: { followUpId: f.id, patientId: e.patientId, encounterId: e.id, from: null, to: "DUE" } });
    }
    const entries = await tx.queueEntry.findMany({ where: { encounterId: e.id, facilityId: ctx.facilityId, status: { in: ["WAITING", "CALLED", "IN_SERVICE"] } }, select: { id: true, status: true } });
    for (const q of entries) {
      await tx.queueEntry.update({ where: { id: q.id }, data: { status: "COMPLETED", completedAt: new Date() } });
      const t = await tx.clinicToken.findUnique({ where: { queueEntryId: q.id }, select: { id: true } });
      if (t) await emitFacilityEvent(tx, { type: "ClinicQueueChanged", aggregateType: "CLINIC_TOKEN", aggregateId: t.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { ticketId: t.id, queueEntryId: q.id, from: q.status, to: "COMPLETED" } });
    }
    await emitFacilityEvent(tx, {
      type: "ClinicVisitFinished", aggregateType: "CLINIC_VISIT", aggregateId: e.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: e.id,
      payload: { encounterId: e.id, patientId: e.patientId, prescriptionLines: lines, labTests, followUp: Boolean(dueOn), vitals: vitals > 0, diagnoses },
    });
  });
  // An OPD visit ends DISCHARGED (the patient left; EncounterClosed), as the Hospital OS's own OPD flow does.
  if (e.status === "REGISTERED") await transitionEncounter(e.id, "IN_CONSULTATION", { byUserId: ctx.session.userId });
  await transitionEncounter(e.id, "DISCHARGED", { byUserId: ctx.session.userId });
  await recordAuditEvent("clinic.visitFinished", ctx.session.userId, { encounterId: e.id, followUp: Boolean(dueOn) }, { facilityId: ctx.facilityId, patientId: e.patientId, encounterId: e.id });
  return { encounterId: e.id, followUpOn: dueOn };
}
