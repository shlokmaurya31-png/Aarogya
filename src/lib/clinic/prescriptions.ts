import { normalizeMedicineName } from "@/lib/medicines/reference";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { createOrderEnvelope } from "@/lib/hospital/orderEnvelope";
import { checkMedicationSafety, writeSafetyWarnings, type SafetyFlag } from "@/lib/hospital/clinicalSafety";
import { generateAndStoreDocument } from "@/lib/documents/service";
import type { Letterhead as PdfLetterhead } from "@/lib/documents/pdf/layout";
import { ageInYears } from "@/lib/patient/age";
import { parseBody } from "./validate";
import { medicineLabel } from "@/lib/medicines/doseText";
import { innKnown, listedStrengths } from "./medicines";
import { carriedMedicines, linesWithoutStrength } from "./rxStrength";
import type { Letterhead } from "./setup";
import type { ClinicContext } from "./context";

/**
 * Clinic first — the prescription (docs/CLINIC_DESIGN.md §4; the 30-second repeat).
 *
 * The doctor writes structured lines (INN, optional brand, strength, dose, frequency, days, timing, instructions),
 * fills them from the patient's last prescription at THIS clinic or from a favourite, sees the safety check (allergy,
 * duplicates, allergy status unknown), and signs. Signing creates, in ONE transaction, a MedicationOrder per line
 * (status ACTIVE: a clinic prescription is the patient's to fill outside; there is no ward pharmacy verification
 * step, so the Hospital OS's PHARMACY_REVIEW path is not used) with its Order envelope and safety warnings, and
 * PrescriptionSigned. A danger flag (a documented allergy) needs the doctor's reason to override, recorded on the line
 * and on its warning. Then the printed PDF (A5 or A4, the clinic's letterhead, the doctor's registration, the INN
 * first) is generated as the visit's ClinicalDocument (DocumentGenerated), which is what the patient receives.
 * A visit has one signed prescription; a correction is a new visit's (never a silent rewrite of a signed one).
 */
export const FREQUENCIES = ["OD", "BD", "TDS", "QID", "HS", "SOS", "STAT", "WEEKLY"] as const;
export const TIMINGS = ["BEFORE_FOOD", "AFTER_FOOD", "WITH_FOOD", "EMPTY_STOMACH", "BEDTIME", "ANY"] as const;
const FREQ_TEXT: Record<(typeof FREQUENCIES)[number], string> = { OD: "Once a day", BD: "Twice a day", TDS: "Three times a day", QID: "Four times a day", HS: "At bedtime", SOS: "When needed", STAT: "Once, now", WEEKLY: "Once a week" };
const TIMING_TEXT: Record<(typeof TIMINGS)[number], string> = { BEFORE_FOOD: "before food", AFTER_FOOD: "after food", WITH_FOOD: "with food", EMPTY_STOMACH: "on an empty stomach", BEDTIME: "at bedtime", ANY: "" };

export const RxLineSchema = z.object({
  inn: z.string().trim().min(2).max(120),
  brand: z.string().trim().min(1).max(80).optional(),
  strength: z.string().trim().max(40).optional(),
  form: z.string().trim().max(20).optional(),
  dose: z.string().trim().min(1).max(40),
  frequency: z.enum(FREQUENCIES),
  days: z.number().int().min(1).max(365).optional(),
  timing: z.enum(TIMINGS).default("ANY"),
  instructions: z.string().trim().max(200).optional(),
}).strict();
export type RxLine = z.infer<typeof RxLineSchema>;

const SignSchema = z.object({
  lines: z.array(RxLineSchema).min(1).max(20),
  repeated: z.enum(["NONE", "LAST", "FAVOURITE"]).default("NONE"),
  favouriteId: z.string().min(1).max(64).optional(),
  advice: z.string().trim().max(500).optional(),
  /** Per line index: the doctor's reason to prescribe despite a danger flag. */
  overrides: z.record(z.string().regex(/^\d{1,2}$/), z.string().trim().min(5).max(300)).default({}),
}).strict();

const CheckSchema = z.object({ lines: z.array(RxLineSchema).min(1).max(20) }).strict();

async function visitAt(ctx: ClinicContext, encounterId: string) {
  const e = await prisma.encounter.findUnique({ where: { id: encounterId }, select: { id: true, facilityId: true, patientId: true, status: true, type: true } });
  if (!e || e.facilityId !== ctx.facilityId || e.type !== "OPD") throw new NotFoundError();
  return e;
}


/** The safety check for a draft (no write): per line, its flags, whether the INN is in the reference lists, and its listed strengths. */
export async function checkPrescription(ctx: ClinicContext, encounterId: string, body: unknown) {
  const { lines } = parseBody(CheckSchema, body);
  const e = await visitAt(ctx, encounterId);
  return { lines: (await flagsFor(e.patientId, lines)).map((c) => ({ ...c, strengths: listedStrengths(lines[c.index].inn) })) };
}

async function flagsFor(patientId: string, lines: RxLine[]) {
  const out: { index: number; flags: SafetyFlag[]; known: boolean }[] = [];
  const seen = new Map<string, number>();
  for (const [index, l] of lines.entries()) {
    const flags = await checkMedicationSafety(patientId, l.brand ?? l.inn, l.inn, "ORAL", l.frequency);
    const key = l.inn.toLowerCase();
    if (seen.has(key)) flags.push({ rule: "duplicate-active-medication", severity: "warning", message: `${l.inn} is on this prescription twice (line ${seen.get(key)! + 1}).`, sourceId: `line-${seen.get(key)}` });
    else seen.set(key, index);
    out.push({ index, flags, known: await innKnown(l.inn) });
  }
  return out;
}

export async function signPrescription(ctx: ClinicContext, encounterId: string, body: unknown) {
  const b = parseBody(SignSchema, body);
  const e = await visitAt(ctx, encounterId);
  if (e.status === "CLOSED" || e.status === "DISCHARGED" || e.status === "CANCELLED") throw new ConflictError("This visit is finished.");
  if (await prisma.medicationOrder.findFirst({ where: { encounterId: e.id, status: { not: "CANCELLED" } }, select: { id: true } })) {
    throw new ConflictError("This visit already has a signed prescription.");
  }
  let carried: string[] = [];
  if (b.repeated === "LAST") carried = carriedMedicines((await lastPrescription(ctx, e.id)).lines);
  if (b.repeated === "FAVOURITE") {
    const f = b.favouriteId ? await prisma.rxFavourite.findUnique({ where: { id: b.favouriteId }, select: { facilityId: true, staffId: true, active: true, items: true } }) : null;
    if (!f || f.facilityId !== ctx.facilityId || f.staffId !== ctx.staffId || !f.active) throw new NotFoundError();
    carried = carriedMedicines(f.items as unknown as RxLine[]);
  }
  const unclear = linesWithoutStrength(b.lines, carried);
  if (unclear.length) throw new BadRequestError(`Choose a strength for ${unclear.map((i) => b.lines[i].inn).join(", ")} before signing: the earlier prescription has none saved.`, { lines: unclear });
  const checked = await flagsFor(e.patientId, b.lines);
  for (const c of checked) {
    if (c.flags.some((f) => f.severity === "danger") && !b.overrides[String(c.index)]) {
      throw new BadRequestError("A line conflicts with a documented allergy. Remove it, or give your reason to prescribe it.", { line: c.index });
    }
  }
  const overridden = checked.filter((c) => c.flags.some((f) => f.severity === "danger")).length;
  await prisma.$transaction(async (tx) => {
    for (const [i, l] of b.lines.entries()) {
      const flags = checked[i].flags;
      const reason = flags.some((f) => f.severity === "danger") ? b.overrides[String(i)] : undefined;
      const envelope = await createOrderEnvelope(tx, { facilityId: ctx.facilityId, encounterId: e.id, patientId: e.patientId, orderingStaffId: ctx.staffId, orderType: "MEDICATION" });
      const order = await tx.medicationOrder.create({
        data: {
          encounterId: e.id, patientId: e.patientId, drugName: l.brand ?? l.inn, genericName: l.inn, dose: l.dose, route: "ORAL", frequency: l.frequency,
          durationDays: l.days, orderedByStaffId: ctx.staffId, status: "ACTIVE", orderId: envelope.id, formulation: l.form, strength: l.strength || null,
          timing: l.timing === "ANY" ? null : l.timing, specialInstructions: l.instructions, prn: l.frequency === "SOS",
          safetyFlags: flags.length ? (flags as unknown as Prisma.InputJsonValue) : undefined, overrideReason: reason,
        },
      });
      await writeSafetyWarnings(tx, order.id, flags);
      if (reason) {
        await tx.medicationSafetyWarning.updateMany({
          where: { medicationOrderId: order.id, severity: "DANGER" },
          data: { overrideReason: reason, acknowledgedByStaffId: ctx.staffId, acknowledgedAt: new Date() },
        });
      }
    }
    // Remember this doctor's choice for each medicine at this clinic, so the next prescription of it needs no typing.
    for (const l of b.lines) {
      const innKey = normalizeMedicineName(l.inn);
      const usual = { form: l.form ?? null, strength: l.strength ?? null, dose: l.dose, frequency: l.frequency, days: l.days ?? null, timing: l.timing };
      await tx.rxUsualLine.upsert({ where: { facilityId_staffId_innKey: { facilityId: ctx.facilityId, staffId: ctx.staffId, innKey } }, create: { facilityId: ctx.facilityId, staffId: ctx.staffId, innKey, ...usual }, update: usual });
    }
    if (b.repeated === "FAVOURITE" && b.favouriteId) {
      await tx.rxFavourite.update({ where: { id: b.favouriteId }, data: { useCount: { increment: 1 }, lastUsedAt: new Date() } });
    }
    await emitFacilityEvent(tx, {
      type: "PrescriptionSigned", aggregateType: "CLINIC_VISIT", aggregateId: e.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: e.id,
      payload: { encounterId: e.id, patientId: e.patientId, lines: b.lines.length, repeated: b.repeated, overridden },
    });
  });
  await recordAuditEvent("clinic.prescriptionSigned", ctx.session.userId, { encounterId: e.id, lines: b.lines.length, repeated: b.repeated, overridden }, { facilityId: ctx.facilityId, patientId: e.patientId, encounterId: e.id });
  const doc = await printPrescription(ctx, e.id, b.advice);
  return { encounterId: e.id, lines: b.lines.length, documentId: doc.clinicalDocumentId, downloadUrl: doc.downloadUrl };
}

/** The printed prescription (and a reprint): a fresh PDF of the signed lines, the visit's ClinicalDocument. */
export async function printPrescription(ctx: ClinicContext, encounterId: string, advice?: string) {
  const e = await visitAt(ctx, encounterId);
  const [orders, patient, settings, diagnoses, followUp, doctor] = await Promise.all([
    prisma.medicationOrder.findMany({ where: { encounterId: e.id, status: { not: "CANCELLED" } }, orderBy: { orderedAt: "asc" } }),
    prisma.patient.findUniqueOrThrow({ where: { id: e.patientId }, select: { fullName: true, uhid: true, sex: true, dob: true } }),
    prisma.clinicSettings.findUnique({ where: { facilityId: ctx.facilityId }, select: { letterhead: true } }),
    prisma.diagnosis.findMany({ where: { encounterId: e.id }, select: { diagnosis: true } }),
    prisma.followUp.findFirst({ where: { encounterId: e.id, status: "DUE" }, select: { dueOn: true } }),
    prisma.doctorProfile.findUnique({ where: { userId: ctx.session.userId }, select: { displayName: true, registrationNumber: true, stateCouncil: true } }),
  ]);
  if (!orders.length) throw new ConflictError("Nothing signed to print yet.");
  if (!settings) throw new NotFoundError();
  const lh = settings.letterhead as unknown as Letterhead;
  const letterhead: PdfLetterhead = {
    facilityName: lh.name, addressLines: lh.addressLines, ...(lh.phone ? { contactLine: `Phone ${lh.phone}` } : {}),
    // The signing doctor's own name and registration (a second doctor at the clinic signs as themselves).
    ...(doctor ? { authorName: doctor.displayName, authorRegistration: `${doctor.registrationNumber} (${doctor.stateCouncil.replace(/_/g, " ")})` } : { authorName: lh.registrationLines[0], authorRegistration: lh.registrationLines[1]?.replace(/^Reg\. No\. /, "") }),
  };
  const age = ageInYears(patient.dob);
  const items = orders.map((o) => ({
    drug: medicineLabel(o),
    dose: o.dose,
    frequency: [FREQ_TEXT[o.frequency as (typeof FREQUENCIES)[number]] ?? o.frequency, o.timing ? TIMING_TEXT[o.timing as (typeof TIMINGS)[number]] : ""].filter(Boolean).join(", "),
    duration: o.durationDays ? `${o.durationDays} day${o.durationDays === 1 ? "" : "s"}` : "",
    ...(o.specialInstructions ? { instructions: o.specialInstructions } : {}),
  }));
  return generateAndStoreDocument(
    {
      type: "prescription",
      patient: { name: patient.fullName, uhid: patient.uhid, ageSex: `${age ?? "?"} y / ${patient.sex.charAt(0)}` },
      ...(diagnoses.length ? { diagnosis: diagnoses.map((d) => d.diagnosis).join("; ") } : {}),
      items,
      ...(advice ? { advice } : {}),
      ...(followUp ? { followUp: followUp.dueOn } : {}),
    },
    { facilityId: ctx.facilityId, letterhead, issuedByUserId: ctx.session.userId, patientId: e.patientId, encounterId: e.id },
  );
}

function linesFromOrders(orders: { genericName: string | null; drugName: string; dose: string; frequency: string; durationDays: number | null; timing: string | null; specialInstructions: string | null; formulation: string | null; strength: string | null }[]): RxLine[] {
  return orders.map((o) => ({
    inn: o.genericName ?? o.drugName,
    ...(o.genericName && o.drugName !== o.genericName ? { brand: o.drugName } : {}),
    ...(o.strength ? { strength: o.strength } : {}),
    ...(o.formulation ? { form: o.formulation } : {}),
    dose: o.dose,
    frequency: (FREQUENCIES as readonly string[]).includes(o.frequency) ? (o.frequency as RxLine["frequency"]) : "OD",
    ...(o.durationDays ? { days: o.durationDays } : {}),
    timing: (TIMINGS as readonly string[]).includes(o.timing ?? "") ? (o.timing as RxLine["timing"]) : "ANY",
    ...(o.specialInstructions ? { instructions: o.specialInstructions } : {}),
  }));
}

const earlierPrescription = (ctx: ClinicContext, e: { id: string; patientId: string }): Prisma.EncounterWhereInput =>
  ({ facilityId: ctx.facilityId, patientId: e.patientId, id: { not: e.id }, type: "OPD", medicationOrders: { some: { status: { not: "CANCELLED" } } } });

/** Is there anything to repeat: an earlier signed prescription for this patient AT THIS CLINIC? */
export async function hasEarlierPrescription(ctx: ClinicContext, e: { id: string; patientId: string }): Promise<boolean> {
  return (await prisma.encounter.count({ where: earlierPrescription(ctx, e), take: 1 })) > 0;
}

/** "Repeat last": the lines of this patient's most recent signed prescription AT THIS CLINIC (never elsewhere). */
export async function lastPrescription(ctx: ClinicContext, encounterId: string) {
  const e = await visitAt(ctx, encounterId);
  const prev = await prisma.encounter.findFirst({
    where: earlierPrescription(ctx, e),
    orderBy: { registeredAt: "desc" }, select: { id: true, registeredAt: true },
  });
  if (!prev) return { from: null, lines: [] as RxLine[] };
  const orders = await prisma.medicationOrder.findMany({ where: { encounterId: prev.id, status: { not: "CANCELLED" } }, orderBy: { orderedAt: "asc" } });
  return { from: prev.registeredAt, lines: linesFromOrders(orders) };
}

// ── Favourites (a doctor's own, at this clinic) ─────────────────────────────

const FavouriteSchema = z.object({ label: z.string().trim().min(2).max(60), lines: z.array(RxLineSchema).min(1).max(20) }).strict();

export async function listFavourites(ctx: ClinicContext) {
  const rows = await prisma.rxFavourite.findMany({ where: { facilityId: ctx.facilityId, staffId: ctx.staffId, active: true }, orderBy: [{ useCount: "desc" }, { createdAt: "asc" }], take: 30 });
  return rows.map((r) => ({ id: r.id, label: r.label, lines: r.items as unknown as RxLine[], useCount: r.useCount }));
}

export async function saveFavourite(ctx: ClinicContext, body: unknown) {
  const b = parseBody(FavouriteSchema, body);
  if ((await prisma.rxFavourite.count({ where: { facilityId: ctx.facilityId, staffId: ctx.staffId, active: true } })) >= 30) throw new BadRequestError("You can keep up to 30 favourites. Remove one first.");
  const f = await prisma.$transaction(async (tx) => {
    const f = await tx.rxFavourite.create({ data: { facilityId: ctx.facilityId, staffId: ctx.staffId, label: b.label, items: b.lines as unknown as Prisma.InputJsonValue } });
    await emitFacilityEvent(tx, { type: "RxFavouriteChanged", aggregateType: "RX_FAVOURITE", aggregateId: f.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { favouriteId: f.id, staffId: ctx.staffId, action: "CREATED", lines: b.lines.length } });
    return f;
  });
  return { id: f.id };
}

export async function removeFavourite(ctx: ClinicContext, favouriteId: string) {
  const f = await prisma.rxFavourite.findUnique({ where: { id: favouriteId } });
  if (!f || f.facilityId !== ctx.facilityId || f.staffId !== ctx.staffId || !f.active) throw new NotFoundError();
  await prisma.$transaction(async (tx) => {
    const r = await tx.rxFavourite.updateMany({ where: { id: f.id, active: true }, data: { active: false } });
    if (r.count !== 1) throw new ConflictError("Already removed.");
    await emitFacilityEvent(tx, { type: "RxFavouriteChanged", aggregateType: "RX_FAVOURITE", aggregateId: f.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, payload: { favouriteId: f.id, staffId: ctx.staffId, action: "REMOVED", lines: (f.items as unknown[]).length } });
  });
  return { removed: true };
}
