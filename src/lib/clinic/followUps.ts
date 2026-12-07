import { z } from "zod";
import { prisma } from "@/lib/db";
import { ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { appNow } from "@/lib/time/clock";
import { addDays, dayKey, facilityTimeZone } from "@/lib/time/zone";
import { ageInYears } from "@/lib/patient/age";
import { queueForFacilityPatientTx, queueForPersonTx } from "@/lib/messaging/queue";
import { parseBody } from "./validate";
import { clinicToday } from "./queue";
import type { ClinicContext } from "./context";

/**
 * Clinic first — follow-ups (docs/CLINIC_DESIGN.md §2). A follow-up is made when a visit finishes (visit.ts). The
 * desk sees who is due; a visit marks it DONE, or the desk cancels it. The day before, the runner queues one
 * FOLLOW_UP_TOMORROW reminder on the patient's opted-in channel (no opt-in: none) and marks the row, with
 * FollowUpChanged (REMINDER_QUEUED). The reminder carries no clinical detail.
 */
export async function dueFollowUps(ctx: ClinicContext, range: "today" | "week" = "today") {
  const today = await clinicToday(ctx.facilityId);
  const until = range === "week" ? addDays(today, 7) : today;
  const rows = await prisma.followUp.findMany({ where: { facilityId: ctx.facilityId, status: "DUE", dueOn: { gte: addDays(today, -7), lte: until } }, orderBy: { dueOn: "asc" }, take: 200 });
  const patients = await prisma.patient.findMany({ where: { id: { in: rows.map((r) => r.patientId) }, facilityId: ctx.facilityId }, select: { id: true, fullName: true, sex: true, dob: true } });
  const by = new Map(patients.map((p) => [p.id, p]));
  return rows.map((r) => ({ id: r.id, dueOn: r.dueOn, overdue: r.dueOn < today, patientId: r.patientId, name: by.get(r.patientId)?.fullName ?? "", sex: by.get(r.patientId)?.sex ?? "", age: ageInYears(by.get(r.patientId)?.dob ?? null), reminded: Boolean(r.reminderQueuedAt), version: r.version }));
}

const ChangeSchema = z.object({ to: z.enum(["DONE", "CANCELLED"]), version: z.number().int().min(1) }).strict();

export async function changeFollowUp(ctx: ClinicContext, followUpId: string, body: unknown) {
  const b = parseBody(ChangeSchema, body);
  const f = await prisma.followUp.findUnique({ where: { id: followUpId } });
  if (!f || f.facilityId !== ctx.facilityId) throw new NotFoundError();
  await prisma.$transaction(async (tx) => {
    const r = await tx.followUp.updateMany({ where: { id: f.id, status: "DUE", version: b.version }, data: { status: b.to, version: { increment: 1 } } });
    if (r.count !== 1) throw new ConflictError("This follow-up changed in the meantime.");
    await emitFacilityEvent(tx, { type: "FollowUpChanged", aggregateType: "FOLLOW_UP", aggregateId: f.id, facilityId: ctx.facilityId, actorUserId: ctx.session.userId, encounterId: f.encounterId, payload: { followUpId: f.id, patientId: f.patientId, encounterId: f.encounterId, from: "DUE", to: b.to } });
  });
  await recordAuditEvent("clinic.followUpChanged", ctx.session.userId, { followUpId: f.id, to: b.to }, { facilityId: ctx.facilityId, patientId: f.patientId });
  return { id: f.id, status: b.to };
}

/** Runner sweep: tomorrow's follow-ups (in each clinic's own zone) get one reminder each, by opt-in only. */
export async function sweepFollowUpReminders(opts: { now?: Date; batchSize?: number } = {}): Promise<{ queued: number }> {
  const now = opts.now ?? appNow();
  const candidates = await prisma.followUp.findMany({ where: { status: "DUE", reminderQueuedAt: null }, orderBy: { dueOn: "asc" }, take: opts.batchSize ?? 200 });
  let queued = 0;
  const tzCache = new Map<string, string>();
  for (const f of candidates) {
    const tz = tzCache.get(f.facilityId) ?? (await facilityTimeZone(prisma, f.facilityId));
    tzCache.set(f.facilityId, tz);
    if (f.dueOn !== addDays(dayKey(now, tz), 1)) continue;
    const link = await prisma.personPatientLink.findFirst({ where: { patientId: f.patientId, facilityId: f.facilityId, status: "ACTIVE" }, select: { personId: true } });
    const ok = await prisma.$transaction(async (tx) => {
      const r = await tx.followUp.updateMany({ where: { id: f.id, status: "DUE", reminderQueuedAt: null }, data: { reminderQueuedAt: now, version: { increment: 1 } } });
      if (r.count !== 1) return false;
      const refs = { facilityId: f.facilityId };
      if (link) await queueForPersonTx(tx, { personId: link.personId, template: "FOLLOW_UP_TOMORROW", refs });
      else await queueForFacilityPatientTx(tx, { facilityId: f.facilityId, patientId: f.patientId, template: "FOLLOW_UP_TOMORROW", refs });
      await emitFacilityEvent(tx, { type: "FollowUpChanged", aggregateType: "FOLLOW_UP", aggregateId: f.id, facilityId: f.facilityId, actorUserId: null, encounterId: f.encounterId, payload: { followUpId: f.id, patientId: f.patientId, encounterId: f.encounterId, from: "DUE", to: "REMINDER_QUEUED" } });
      return true;
    });
    if (ok) queued += 1;
  }
  return { queued };
}
