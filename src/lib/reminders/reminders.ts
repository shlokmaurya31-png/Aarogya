import { doseWithStrength } from "@/lib/medicines/doseText";
import { z } from "zod";
import type { Prisma, ReminderChannel } from "@prisma/client";
import { prisma } from "@/lib/db";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitDomainEvent } from "@/lib/events/emit";
import { requireOwnedPerson } from "@/lib/person/access";
import { requireProxy } from "@/lib/household/grants";
import { memberRecords } from "@/lib/household/proxy";
import { queuePersonNotificationTx } from "@/lib/person/notifications";
import { queueForPersonTx } from "@/lib/messaging/queue";
import { appNow } from "@/lib/time/clock";
import { addDays, dayKey, zonedInstant } from "@/lib/time/zone";
import { parseBody } from "@/lib/clinic/validate";

/**
 * Patient experience — reminders (docs/PATIENT_EXPERIENCE_DESIGN.md §7). Opt-in only: a plan exists because the person
 * (or their proxy, with VIEW and PRESCRIPTIONS) turned it on for one prescription line. The sweep sends at most one
 * message per plan per dose time (ReminderDose's unique key), never between 22:00 and 07:00 India time (moved to 07:00),
 * and a stopped plan sends nothing more. A missed dose is never chased. A proxy's reminders go to the proxy.
 */
export const TZ = "Asia/Kolkata";
export const QUIET_FROM = 22 * 60, QUIET_UNTIL = 7 * 60;
const DEFAULT_TIMES: Record<string, string[]> = { OD: ["09:00"], BD: ["09:00", "21:00"], TDS: ["09:00", "14:00", "21:00"], QID: ["08:00", "12:00", "16:00", "21:00"], HS: ["21:00"], WEEKLY: ["09:00"] };
const TIME = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const CreateSchema = z.object({
  medicationOrderId: z.string().min(1).max(64),
  memberPersonId: z.string().min(1).max(64).optional(),
  times: z.array(TIME).min(1).max(6).optional(),
  channel: z.enum(["APP", "WHATSAPP", "SMS"]).default("APP"),
}).strict();
const ChangeSchema = z.object({ times: z.array(TIME).min(1).max(6), version: z.number().int().min(1) }).strict();
const MarkSchema = z.object({ to: z.enum(["TAKEN", "SKIPPED"]) }).strict();

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** A dose time in quiet hours moves to 07:00. */
export const outOfQuietHours = (m: number) => (m >= QUIET_FROM || m < QUIET_UNTIL ? QUIET_UNTIL : m);

/** The person whose medicine it is, and who is reminded: the owner, or a proxy with VIEW and PRESCRIPTIONS. */
async function subject(userId: string, memberPersonId?: string) {
  const own = await requireOwnedPerson(userId);
  if (!memberPersonId || memberPersonId === own) return { personId: own, recipientPersonId: own };
  const p = await requireProxy(userId, memberPersonId, "VIEW");
  if (!p.categories.includes("PRESCRIPTIONS")) throw new NotFoundError();
  return { personId: memberPersonId, recipientPersonId: own };
}

async function planFor(userId: string, planId: string) {
  const own = await requireOwnedPerson(userId);
  const plan = await prisma.reminderPlan.findUnique({ where: { id: planId } });
  if (!plan || plan.recipientPersonId !== own) throw new NotFoundError();
  return plan;
}

async function optedIn(personId: string, channel: ReminderChannel) {
  if (channel === "APP") return true;
  const pref = await prisma.messagingPreference.findUnique({ where: { personId_channel: { personId, channel } }, select: { status: true } });
  return pref?.status === "OPTED_IN";
}

export async function createReminder(userId: string, body: unknown) {
  const b = parseBody(CreateSchema, body);
  const s = await subject(userId, b.memberPersonId);
  const order = await prisma.medicationOrder.findUnique({ where: { id: b.medicationOrderId }, select: { id: true, patientId: true, frequency: true, durationDays: true, orderedAt: true, status: true } });
  const records = await memberRecords(s.personId);
  if (!order || !records.patientIds.includes(order.patientId)) throw new NotFoundError();
  if (order.status === "CANCELLED" || order.status === "DISCONTINUED") throw new ConflictError("This medicine has been stopped.");
  const times = [...new Set(b.times ?? DEFAULT_TIMES[order.frequency] ?? [])].sort();
  if (!times.length) throw new BadRequestError("This medicine is taken when needed. Choose the times for a reminder.");
  if (!(await optedIn(s.recipientPersonId, b.channel))) throw new BadRequestError("Turn on messages on that channel in Settings first, or choose reminders in the app.");
  const today = dayKey(appNow(), TZ);
  const endsOn = order.durationDays ? addDays(dayKey(order.orderedAt, TZ), order.durationDays - 1) : null;
  if (endsOn && endsOn < today) throw new ConflictError("This course has already ended.");
  const plan = await prisma.$transaction(async (tx) => {
    if (await tx.reminderPlan.findFirst({ where: { recipientPersonId: s.recipientPersonId, medicationOrderId: order.id, status: "ACTIVE" }, select: { id: true } })) throw new ConflictError("A reminder for this medicine is already on.");
    const p = await tx.reminderPlan.create({ data: { personId: s.personId, recipientPersonId: s.recipientPersonId, kind: "MEDICINE", medicationOrderId: order.id, times, startsOn: today, endsOn, channel: b.channel, createdByUserId: userId } });
    await emitDomainEvent(tx, { type: "ReminderPlanChanged", aggregateId: p.id, personId: s.recipientPersonId, actorUserId: userId, payload: { planId: p.id, personId: s.personId, recipientPersonId: s.recipientPersonId, kind: "MEDICINE", action: "CREATED" } });
    return p;
  });
  await recordAuditEvent("reminder.created", userId, { planId: plan.id, channel: b.channel, proxy: s.personId !== s.recipientPersonId });
  return { id: plan.id, times, endsOn, channel: b.channel };
}

export async function changeReminder(userId: string, planId: string, body: unknown) {
  const b = parseBody(ChangeSchema, body);
  const plan = await planFor(userId, planId);
  if (plan.status !== "ACTIVE") throw new ConflictError("This reminder is off.");
  await prisma.$transaction(async (tx) => {
    const r = await tx.reminderPlan.updateMany({ where: { id: plan.id, version: b.version, status: "ACTIVE" }, data: { times: [...new Set(b.times)].sort(), version: { increment: 1 } } });
    if (r.count !== 1) throw new ConflictError("This reminder changed in the meantime.");
    await emitDomainEvent(tx, { type: "ReminderPlanChanged", aggregateId: plan.id, personId: plan.recipientPersonId, actorUserId: userId, payload: { planId: plan.id, personId: plan.personId, recipientPersonId: plan.recipientPersonId, kind: plan.kind, action: "CHANGED" } });
  });
  return { id: plan.id };
}

/** Off stops it at once: no further dose is sent (any not yet sent is cancelled). */
export async function stopReminder(userId: string, planId: string) {
  const plan = await planFor(userId, planId);
  if (plan.status !== "ACTIVE") return { id: plan.id, status: plan.status };
  await prisma.$transaction(async (tx) => {
    const r = await tx.reminderPlan.updateMany({ where: { id: plan.id, status: "ACTIVE" }, data: { status: "STOPPED", version: { increment: 1 } } });
    if (r.count !== 1) throw new ConflictError("This reminder changed in the meantime.");
    await tx.reminderDose.updateMany({ where: { planId: plan.id, status: "DUE" }, data: { status: "CANCELLED" } });
    await emitDomainEvent(tx, { type: "ReminderPlanChanged", aggregateId: plan.id, personId: plan.recipientPersonId, actorUserId: userId, payload: { planId: plan.id, personId: plan.personId, recipientPersonId: plan.recipientPersonId, kind: plan.kind, action: "STOPPED" } });
  });
  await recordAuditEvent("reminder.stopped", userId, { planId: plan.id });
  return { id: plan.id, status: "STOPPED" };
}

export async function markDose(userId: string, doseId: string, body: unknown) {
  const { to } = parseBody(MarkSchema, body);
  const dose = await prisma.reminderDose.findUnique({ where: { id: doseId } });
  if (!dose) throw new NotFoundError();
  const plan = await planFor(userId, dose.planId);
  if (!["DUE", "SENT"].includes(dose.status)) throw new ConflictError("Already marked.");
  await prisma.$transaction(async (tx) => {
    const r = await tx.reminderDose.updateMany({ where: { id: dose.id, version: dose.version }, data: { status: to, markedAt: appNow(), version: { increment: 1 } } });
    if (r.count !== 1) throw new ConflictError("Already marked.");
    await emitDomainEvent(tx, { type: "ReminderDoseMarked", aggregateId: plan.id, personId: plan.recipientPersonId, actorUserId: userId, payload: { planId: plan.id, doseId: dose.id, personId: plan.recipientPersonId, to } });
  });
  return { id: dose.id, status: to };
}

/** The reminders this person receives, with today's doses (for the home's "Today" and the Reminders screen). */
export async function myReminders(userId: string) {
  const own = await requireOwnedPerson(userId);
  const plans = await prisma.reminderPlan.findMany({ where: { recipientPersonId: own, status: "ACTIVE" }, orderBy: { createdAt: "asc" }, take: 50 });
  const orders = await prisma.medicationOrder.findMany({ where: { id: { in: plans.map((p) => p.medicationOrderId).filter((x): x is string => !!x) } }, select: { id: true, drugName: true, genericName: true, strength: true, dose: true, frequency: true } });
  const persons = await prisma.person.findMany({ where: { id: { in: [...new Set(plans.map((p) => p.personId))] } }, select: { id: true, displayName: true } });
  const today = dayKey(appNow(), TZ);
  const doses = await prisma.reminderDose.findMany({ where: { planId: { in: plans.map((p) => p.id) }, dueAt: { gte: zonedInstant(today, 0, TZ), lt: zonedInstant(addDays(today, 1), 0, TZ) } }, orderBy: { dueAt: "asc" } });
  return {
    reminders: plans.map((p) => {
      const o = orders.find((x) => x.id === p.medicationOrderId);
      return {
        id: p.id, version: p.version, medicationOrderId: p.medicationOrderId, times: p.times, channel: p.channel, endsOn: p.endsOn, forSelf: p.personId === own, forName: persons.find((x) => x.id === p.personId)?.displayName ?? "",
        medicine: o ? { name: o.genericName ?? o.drugName, brand: o.genericName && o.drugName !== o.genericName ? o.drugName : null, dose: doseWithStrength(o), frequency: o.frequency } : null,
        today: doses.filter((d) => d.planId === p.id).map((d) => ({ id: d.id, dueAt: d.dueAt.toISOString(), status: d.status })),
      };
    }),
  };
}

/**
 * Runner sweep: every active medicine plan's dose times that have come (within the last two hours, so a late tick
 * still sends and an old one never does). One ReminderDose per plan per time; its message (app, or the opted-in
 * channel) and ReminderDue in the same transaction. A course past its end is ENDED.
 */
export async function sweepReminders(opts: { now?: Date; batchSize?: number } = {}): Promise<{ sent: number; ended: number }> {
  const now = opts.now ?? appNow();
  const today = dayKey(now, TZ);
  const plans = await prisma.reminderPlan.findMany({ where: { status: "ACTIVE", kind: "MEDICINE" }, orderBy: { id: "asc" }, take: opts.batchSize ?? 500 });
  let sent = 0, ended = 0;
  for (const p of plans) {
    if (p.endsOn && p.endsOn < today) {
      await prisma.$transaction(async (tx) => {
        const r = await tx.reminderPlan.updateMany({ where: { id: p.id, status: "ACTIVE" }, data: { status: "ENDED", version: { increment: 1 } } });
        if (r.count === 1) await emitDomainEvent(tx, { type: "ReminderPlanChanged", aggregateId: p.id, personId: p.recipientPersonId, actorUserId: null, payload: { planId: p.id, personId: p.personId, recipientPersonId: p.recipientPersonId, kind: p.kind, action: "ENDED" } });
      });
      ended += 1;
      continue;
    }
    if (p.startsOn > today) continue;
    const dueTimes = [...new Set(p.times.map((t) => outOfQuietHours(minutes(t))))].map((m) => zonedInstant(today, m, TZ));
    for (const dueAt of dueTimes) {
      if (dueAt > now || now.getTime() - dueAt.getTime() > 2 * 3_600_000) continue;
      const done = await prisma.$transaction(async (tx) => {
        const live = await tx.reminderPlan.findUnique({ where: { id: p.id }, select: { status: true } });
        if (live?.status !== "ACTIVE") return false;
        const existing = await tx.reminderDose.findUnique({ where: { planId_dueAt: { planId: p.id, dueAt } }, select: { id: true } });
        if (existing) return false;
        const dose = await tx.reminderDose.create({ data: { planId: p.id, dueAt, status: "SENT", sentAt: now } });
        await emitDomainEvent(tx, { type: "ReminderDue", aggregateId: p.id, personId: p.recipientPersonId, actorUserId: null, payload: { planId: p.id, doseId: dose.id, personId: p.recipientPersonId, channel: p.channel } });
        if (p.channel === "APP") await queuePersonNotificationTx(tx, { personId: p.recipientPersonId, kind: "REMINDER_DUE", dedupeKey: `REMINDER_DUE:${dose.id}` });
        else await queueForPersonTx(tx as Prisma.TransactionClient, { personId: p.recipientPersonId, template: "REMINDER_DUE", channel: p.channel });
        return true;
      }).catch((e: { code?: string }) => { if (e?.code === "P2002") return false; throw e; });
      if (done) sent += 1;
    }
  }
  return { sent, ended };
}
