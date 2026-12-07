import { z } from "zod";
import type { Prisma, QueueEntryStatus } from "@prisma/client";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { appNow } from "@/lib/time/clock";
import { dayKey, facilityTimeZone } from "@/lib/time/zone";
import { registerPatient } from "@/lib/patient/registration";
import { patientSearchWhere } from "@/lib/hospital/patientSearch";
import { ageInYears } from "@/lib/patient/age";
import { normalizePhone } from "@/lib/person/linking";
import { parseBody } from "./validate";
import type { ClinicContext } from "./context";

/**
 * Clinic first — the front desk's day (docs/CLINIC_DESIGN.md §2, "Today", "New walk-in", "Appointments").
 *
 * A token is the clinic's number for the day (A-07). Issuing one creates the doctor's OPD queue entry and the token in
 * one transaction, under a per-clinic-per-day advisory lock, so the same number is never given twice, with
 * ClinicTokenIssued. Everything is the clinic's own data: its patients, its queue. A patient registered here is a new
 * record of THIS clinic; linking it to the person's Aarogya account is the existing verified-linking flow, never a match.
 */
const OPD = "OPD_DOCTOR";

export async function clinicToday(facilityId: string): Promise<string> {
  return dayKey(appNow(), await facilityTimeZone(prisma, facilityId));
}

function tokenLabel(prefix: string, n: number) {
  return `${prefix}-${String(n).padStart(2, "0")}`;
}

async function issueTokenTx(tx: Prisma.TransactionClient, ctx: ClinicContext, input: { patientId: string; source: "WALK_IN" | "APPOINTMENT"; appointmentId?: string; roomId?: string | null; day: string; prefix: string }) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`clinic-token:${ctx.facilityId}:${input.day}`}))`;
  const last = await tx.clinicToken.findFirst({ where: { facilityId: ctx.facilityId, day: input.day }, orderBy: { number: "desc" }, select: { number: true } });
  const number = (last?.number ?? 0) + 1;
  const entry = await tx.queueEntry.create({
    data: { facilityId: ctx.facilityId, queueType: OPD, patientId: input.patientId, appointmentId: input.appointmentId, priorityScore: 100, priorityReason: input.source === "APPOINTMENT" ? "Appointment" : "Walk-in", createdByStaffId: ctx.staffId },
  });
  const token = await tx.clinicToken.create({
    data: { facilityId: ctx.facilityId, day: input.day, number, label: tokenLabel(input.prefix, number), queueEntryId: entry.id, patientId: input.patientId, source: input.source, roomId: input.roomId ?? null },
  });
  await emitFacilityEvent(tx, {
    type: "ClinicTokenIssued", aggregateType: "CLINIC_TOKEN", aggregateId: token.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId,
    payload: { ticketId: token.id, queueEntryId: entry.id, patientId: input.patientId, source: input.source },
  });
  return token;
}

async function roomOf(facilityId: string, roomId: string | undefined) {
  if (!roomId) return null;
  const r = await prisma.clinicRoom.findUnique({ where: { id: roomId }, select: { facilityId: true, active: true } });
  if (!r || r.facilityId !== facilityId || !r.active) throw new NotFoundError();
  return roomId;
}

const WalkInSchema = z.union([
  z.object({ patientId: z.string().min(1).max(64), roomId: z.string().min(1).max(64).optional() }).strict(),
  z.object({
    fullName: z.string().trim().min(2).max(120),
    sex: z.enum(["MALE", "FEMALE", "OTHER"]),
    ageYears: z.number().int().min(0).max(120),
    phone: z.string().trim().regex(/^[0-9+ -]{10,16}$/),
    roomId: z.string().min(1).max(64).optional(),
  }).strict(),
]);

/** A walk-in: an existing patient of this clinic, or a new one registered with name, sex, age and phone; then a token. */
export async function registerWalkIn(ctx: ClinicContext, body: unknown) {
  const b = parseBody(WalkInSchema, body);
  const settings = await prisma.clinicSettings.findUnique({ where: { facilityId: ctx.facilityId }, select: { tokenPrefix: true } });
  if (!settings) throw new NotFoundError();
  const roomId = await roomOf(ctx.facilityId, b.roomId);
  let patientId: string;
  let created = false;
  if ("patientId" in b) {
    const p = await prisma.patient.findUnique({ where: { id: b.patientId }, select: { facilityId: true, mergedIntoId: true } });
    if (!p || p.facilityId !== ctx.facilityId || p.mergedIntoId) throw new NotFoundError();
    patientId = b.patientId;
  } else {
    const phone = normalizePhone(b.phone);
    if (!/^\+?\d{10,13}$/.test(phone.replace(/\s/g, ""))) throw new BadRequestError("Give a 10-digit mobile number.");
    const p = await registerPatient({ facilityId: ctx.facilityId, byUserId: ctx.session.userId, fullName: b.fullName, sex: b.sex, ageYears: b.ageYears, phone });
    patientId = p.id;
    created = true;
  }
  const day = await clinicToday(ctx.facilityId);
  const token = await prisma.$transaction((tx) => issueTokenTx(tx, ctx, { patientId, source: "WALK_IN", roomId, day, prefix: settings.tokenPrefix }));
  await recordAuditEvent("clinic.tokenIssued", ctx.session.userId, { tokenId: token.id, newPatient: created }, { facilityId: ctx.facilityId, patientId });
  return { tokenId: token.id, label: token.label, patientId, newPatient: created };
}

/** An appointment's patient has arrived: a token, linked to the appointment (at most one). */
export async function arriveAppointment(ctx: ClinicContext, appointmentId: string) {
  const appt = await prisma.appointment.findUnique({ where: { id: appointmentId }, select: { id: true, facilityId: true, patientId: true, status: true } });
  if (!appt || appt.facilityId !== ctx.facilityId) throw new NotFoundError();
  if (["CANCELLED", "NO_SHOW", "COMPLETED"].includes(appt.status)) throw new ConflictError("This appointment is closed.");
  if (await prisma.queueEntry.findFirst({ where: { appointmentId: appt.id, facilityId: ctx.facilityId }, select: { id: true } })) throw new ConflictError("This patient already has a token.");
  const settings = await prisma.clinicSettings.findUnique({ where: { facilityId: ctx.facilityId }, select: { tokenPrefix: true } });
  if (!settings) throw new NotFoundError();
  const day = await clinicToday(ctx.facilityId);
  const token = await prisma.$transaction((tx) => issueTokenTx(tx, ctx, { patientId: appt.patientId, source: "APPOINTMENT", appointmentId: appt.id, day, prefix: settings.tokenPrefix }));
  await recordAuditEvent("clinic.tokenIssued", ctx.session.userId, { tokenId: token.id, appointment: true }, { facilityId: ctx.facilityId, patientId: appt.patientId });
  return { tokenId: token.id, label: token.label, patientId: appt.patientId };
}

const MOVES: Record<string, { from: QueueEntryStatus[]; stamp?: "calledAt" | "startedAt" | "completedAt" }> = {
  CALLED: { from: ["WAITING"], stamp: "calledAt" },
  IN_SERVICE: { from: ["WAITING", "CALLED"], stamp: "startedAt" },
  COMPLETED: { from: ["IN_SERVICE", "CALLED", "WAITING"], stamp: "completedAt" },
  SKIPPED: { from: ["WAITING", "CALLED"] },
  CANCELLED: { from: ["WAITING", "CALLED"] },
};
const MoveSchema = z.object({ to: z.enum(["CALLED", "IN_SERVICE", "COMPLETED", "SKIPPED", "CANCELLED"]), roomId: z.string().min(1).max(64).optional() }).strict();

/** Moves a token along the queue (compare-and-set on the queue entry's status). */
export async function moveToken(ctx: ClinicContext, tokenId: string, body: unknown) {
  const b = parseBody(MoveSchema, body);
  const t = await prisma.clinicToken.findUnique({ where: { id: tokenId } });
  if (!t || t.facilityId !== ctx.facilityId) throw new NotFoundError();
  const roomId = b.roomId ? await roomOf(ctx.facilityId, b.roomId) : undefined;
  const rule = MOVES[b.to];
  return prisma.$transaction(async (tx) => {
    const q = await tx.queueEntry.findUniqueOrThrow({ where: { id: t.queueEntryId }, select: { status: true } });
    if (!rule.from.includes(q.status)) throw new ConflictError("This token has already moved on.");
    const r = await tx.queueEntry.updateMany({
      where: { id: t.queueEntryId, status: q.status },
      data: { status: b.to, ...(rule.stamp ? { [rule.stamp]: new Date() } : {}), ...(b.to === "IN_SERVICE" ? { practitionerStaffId: ctx.staffId } : {}) },
    });
    if (r.count !== 1) throw new ConflictError("This token has already moved on.");
    if (roomId) await tx.clinicToken.update({ where: { id: t.id }, data: { roomId } });
    await emitFacilityEvent(tx, {
      type: "ClinicQueueChanged", aggregateType: "CLINIC_TOKEN", aggregateId: t.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId,
      payload: { ticketId: t.id, queueEntryId: t.queueEntryId, from: q.status, to: b.to },
    });
    return { tokenId: t.id, status: b.to };
  });
}

/** Today's tokens, in order, with what the desk needs (name, age, sex, status, room). The clinic's own patients only. */
export async function todayBoard(ctx: ClinicContext) {
  const day = await clinicToday(ctx.facilityId);
  const tokens = await prisma.clinicToken.findMany({ where: { facilityId: ctx.facilityId, day }, orderBy: { number: "asc" }, take: 300 });
  const [entries, patients, rooms, encounters] = await Promise.all([
    prisma.queueEntry.findMany({ where: { id: { in: tokens.map((t) => t.queueEntryId) }, facilityId: ctx.facilityId }, select: { id: true, status: true, encounterId: true } }),
    prisma.patient.findMany({ where: { id: { in: [...new Set(tokens.map((t) => t.patientId))] }, facilityId: ctx.facilityId }, select: { id: true, fullName: true, sex: true, dob: true } }),
    prisma.clinicRoom.findMany({ where: { facilityId: ctx.facilityId }, select: { id: true, name: true } }),
    prisma.encounter.findMany({ where: { facilityId: ctx.facilityId, patientId: { in: tokens.map((t) => t.patientId) }, registeredAt: { gte: new Date(Date.now() - 86_400_000) } }, select: { id: true, patientId: true } }),
  ]);
  const e = new Map(entries.map((x) => [x.id, x]));
  const p = new Map(patients.map((x) => [x.id, x]));
  const r = new Map(rooms.map((x) => [x.id, x.name]));
  const enc = new Map(encounters.map((x) => [x.patientId, x.id]));
  const rows = tokens.map((t) => {
    const pt = p.get(t.patientId);
    return {
      tokenId: t.id, label: t.label, source: t.source, status: e.get(t.queueEntryId)?.status ?? "WAITING", room: t.roomId ? r.get(t.roomId) ?? null : null,
      patientId: t.patientId, name: pt?.fullName ?? "", sex: pt?.sex ?? "", age: pt ? ageInYears(pt.dob) : null,
      encounterId: e.get(t.queueEntryId)?.encounterId ?? enc.get(t.patientId) ?? null,
    };
  });
  return { day, waiting: rows.filter((x) => x.status === "WAITING" || x.status === "CALLED").length, seen: rows.filter((x) => x.status === "COMPLETED").length, tokens: rows };
}

/** The clinic's own patients by phone, name or UHID (never another facility's). */
export async function findClinicPatients(ctx: ClinicContext, q: string) {
  const term = q.trim().slice(0, 60);
  if (term.length < 3) return { patients: [] };
  const rows = await prisma.patient.findMany({ where: { ...patientSearchWhere(ctx.facilityId, term), mergedIntoId: null }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, fullName: true, sex: true, dob: true, uhid: true, phone: true } });
  return { patients: rows.map((x) => ({ id: x.id, name: x.fullName, sex: x.sex, age: ageInYears(x.dob), uhid: x.uhid, phoneLast4: x.phone ? x.phone.replace(/\D/g, "").slice(-4) : null })) };
}
