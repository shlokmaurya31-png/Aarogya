import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { recordAuditEvent } from "@/lib/auth/audit";
import { emitFacilityEvent } from "@/lib/events/facilityEvent";
import { queueForFacilityPatientTx, queueForPersonTx, queueForStaffTx } from "@/lib/messaging/queue";
import { queuePersonNotificationTx } from "@/lib/person/notifications";
import { appNow } from "@/lib/time/clock";

/**
 * Clinic pilot (b) — a critical result on a doctor's order, until a doctor at the ordering clinic acknowledges it
 * (docs/LAB_DESIGN.md §8). Never any clinical content outside the app: the messages say only that a result needs
 * attention, and the in-app alert links to the visit (a logged read).
 *
 *   raise        (the lab-critical-alert consumer, after the release commits) the ordering doctor: an in-app alert
 *                and, on their own WhatsApp/SMS opt-in, "A critical result needs your attention. Open Aarogya."
 *   acknowledge  the ordering doctor (or the doctor it was escalated to) opens the alert: ACKNOWLEDGED.
 *   sweep        (the runner, on the app clock) not acknowledged after 15 minutes: escalated once to another doctor
 *                at the same clinic (the same alert and message), or, with no other doctor there, the patient is told
 *                to contact their doctor (in the app if they have Aarogya, and on the channel they opted into).
 * Each step is one transaction with its event, and audited.
 */
export const ESCALATE_AFTER_MS = 15 * 60_000;
const ALERT_TITLE = "Critical lab result";

async function staffAlertTx(tx: Prisma.TransactionClient, a: { facilityId: string; staffId: string; accessionId: string; patientId: string; encounterId: string | null; labName: string; escalated: boolean }) {
  await tx.notification.create({
    data: {
      facilityId: a.facilityId, recipientStaffId: a.staffId, type: "LAB_CRITICAL", category: "CLINICAL", priority: "CRITICAL", title: ALERT_TITLE,
      body: a.escalated
        ? `${a.labName} released a report with a critical value that its ordering doctor hasn't opened. Open the visit to see it.`
        : `${a.labName} has released a report with a critical value. Open the visit to see it.`,
      linkHref: a.encounterId ? `/clinic/visit/${a.encounterId}` : null, patientId: a.patientId, encounterId: a.encounterId, sourceType: "LAB_ACCESSION", sourceId: a.accessionId,
    },
  });
  // The doctor's own alert opt-in on their verified work phone: the no-content notice.
  const user = await tx.hospitalStaffProfile.findUnique({ where: { id: a.staffId }, select: { userId: true } });
  return user ? queueForStaffTx(tx, { userId: user.userId, facilityId: a.facilityId, template: "STAFF_CRITICAL_ALERT" }) : null;
}

export async function raiseCriticalAlert(input: { accessionId: string; requisitionId: string; now?: Date }): Promise<{ alertId: string; messaged: boolean } | null> {
  const r = await prisma.labRequisition.findUnique({ where: { id: input.requisitionId }, select: { facilityId: true, orderingStaffId: true, patientId: true, encounterId: true, labFacilityId: true } });
  if (!r) return null;
  if (await prisma.labCriticalAlert.findUnique({ where: { accessionId: input.accessionId }, select: { id: true } })) return null;
  const lab = await prisma.facility.findUnique({ where: { id: r.labFacilityId }, select: { name: true } });
  const now = input.now ?? appNow();
  const out = await prisma.$transaction(async (tx) => {
    const alert = await tx.labCriticalAlert.create({
      data: { facilityId: r.facilityId, accessionId: input.accessionId, requisitionId: input.requisitionId, patientId: r.patientId, encounterId: r.encounterId, orderingStaffId: r.orderingStaffId, raisedAt: now, escalateAfter: new Date(now.getTime() + ESCALATE_AFTER_MS) },
    });
    const messageId = await staffAlertTx(tx, { facilityId: r.facilityId, staffId: r.orderingStaffId, accessionId: input.accessionId, patientId: r.patientId, encounterId: r.encounterId, labName: lab?.name ?? "A lab", escalated: false });
    await emitFacilityEvent(tx, {
      type: "LabCriticalAlertRaised", aggregateType: "LAB_ACCESSION", aggregateId: input.accessionId, facilityId: r.facilityId, actorUserId: null, encounterId: r.encounterId ?? undefined,
      payload: { alertId: alert.id, facilityId: r.facilityId, accessionId: input.accessionId, staffId: r.orderingStaffId, messaged: !!messageId },
    });
    return { alertId: alert.id, messaged: !!messageId };
  });
  await recordAuditEvent("lab.criticalAlertRaised", null, { alertId: out.alertId, accessionId: input.accessionId, messaged: out.messaged }, { facilityId: r.facilityId, patientId: r.patientId });
  return out;
}

/** The doctor opened the alert. Only the ordering doctor, or the doctor it was escalated to, at that clinic. */
export async function acknowledgeCriticalAlert(ctx: { facilityId: string; staffId: string; session: { userId: string } }, accessionId: string, now: Date = appNow()) {
  const a = await prisma.labCriticalAlert.findUnique({ where: { accessionId } });
  if (!a || a.facilityId !== ctx.facilityId || (a.orderingStaffId !== ctx.staffId && a.escalatedToStaffId !== ctx.staffId)) return null;
  if (a.status === "ACKNOWLEDGED") return { status: a.status };
  const ok = await prisma.$transaction(async (tx) => {
    const u = await tx.labCriticalAlert.updateMany({ where: { id: a.id, version: a.version }, data: { status: "ACKNOWLEDGED", acknowledgedAt: now, acknowledgedByStaffId: ctx.staffId, version: { increment: 1 } } });
    if (u.count !== 1) return false;
    await emitFacilityEvent(tx, {
      type: "LabCriticalAlertAcknowledged", aggregateType: "LAB_ACCESSION", aggregateId: accessionId, facilityId: a.facilityId, actorUserId: ctx.session.userId, encounterId: a.encounterId ?? undefined,
      payload: { alertId: a.id, facilityId: a.facilityId, accessionId, staffId: ctx.staffId, from: a.status, minutes: Math.round((now.getTime() - a.raisedAt.getTime()) / 60_000) },
    });
    return true;
  });
  if (ok) await recordAuditEvent("lab.criticalAlertAcknowledged", ctx.session.userId, { alertId: a.id, accessionId, from: a.status }, { facilityId: a.facilityId, patientId: a.patientId });
  return { status: ok ? "ACKNOWLEDGED" : a.status };
}

async function otherDoctor(facilityId: string, notStaffId: string): Promise<string | null> {
  const m = await prisma.facilityMembership.findMany({
    where: { facilityId, status: "ACTIVE", user: { role: "DOCTOR", lockedAt: null } },
    orderBy: [{ isAdmin: "desc" }, { createdAt: "asc" }], select: { userId: true },
  });
  for (const x of m) {
    const s = await prisma.hospitalStaffProfile.findUnique({ where: { userId: x.userId }, select: { id: true } });
    if (s && s.id !== notStaffId) return s.id;
  }
  return null;
}

/** The runner's sweep: alerts past their 15 minutes, escalated once (or the patient told). Idempotent per alert. */
export async function sweepCriticalAlerts(opts: { now?: Date; batchSize?: number } = {}): Promise<{ escalated: number; patientsTold: number }> {
  const now = opts.now ?? appNow();
  const due = await prisma.labCriticalAlert.findMany({ where: { status: "OPEN", escalateAfter: { lte: now } }, orderBy: { escalateAfter: "asc" }, take: opts.batchSize ?? 100 });
  let escalated = 0, patientsTold = 0;
  for (const a of due) {
    const to = await otherDoctor(a.facilityId, a.orderingStaffId);
    const req = await prisma.labRequisition.findUnique({ where: { id: a.requisitionId }, select: { labFacilityId: true } });
    const lab = req ? await prisma.facility.findUnique({ where: { id: req.labFacilityId }, select: { name: true } }) : null;
    const link = to ? null : await prisma.personPatientLink.findFirst({ where: { patientId: a.patientId, facilityId: a.facilityId, status: "ACTIVE" }, select: { personId: true } });
    const done = await prisma.$transaction(async (tx) => {
      const u = await tx.labCriticalAlert.updateMany({
        where: { id: a.id, status: "OPEN", version: a.version },
        data: to ? { status: "ESCALATED", escalatedAt: now, escalatedToStaffId: to, version: { increment: 1 } } : { status: "PATIENT_TOLD", patientToldAt: now, version: { increment: 1 } },
      });
      if (u.count !== 1) return null;
      if (to) {
        const messageId = await staffAlertTx(tx, { facilityId: a.facilityId, staffId: to, accessionId: a.accessionId, patientId: a.patientId, encounterId: a.encounterId, labName: lab?.name ?? "A lab", escalated: true });
        await emitFacilityEvent(tx, {
          type: "LabCriticalAlertEscalated", aggregateType: "LAB_ACCESSION", aggregateId: a.accessionId, facilityId: a.facilityId, actorUserId: null, encounterId: a.encounterId ?? undefined,
          payload: { alertId: a.id, facilityId: a.facilityId, accessionId: a.accessionId, fromStaffId: a.orderingStaffId, toStaffId: to, messaged: !!messageId },
        });
        return "ESCALATED" as const;
      }
      // No other doctor here: the patient is asked to contact their doctor (no test, no value).
      let inApp = false, messaged = false;
      if (link) {
        inApp = !!(await queuePersonNotificationTx(tx, { personId: link.personId, kind: "LAB_CONTACT_DOCTOR", dedupeKey: `LAB_CONTACT_DOCTOR:${a.accessionId}` }));
        messaged = !!(await queueForPersonTx(tx, { personId: link.personId, template: "LAB_CONTACT_DOCTOR", refs: { facilityId: a.facilityId } }));
      } else {
        messaged = !!(await queueForFacilityPatientTx(tx, { facilityId: a.facilityId, patientId: a.patientId, template: "LAB_CONTACT_DOCTOR", refs: { facilityId: a.facilityId } }));
      }
      await emitFacilityEvent(tx, {
        type: "LabCriticalAlertPatientTold", aggregateType: "LAB_ACCESSION", aggregateId: a.accessionId, facilityId: a.facilityId, actorUserId: null, encounterId: a.encounterId ?? undefined,
        payload: { alertId: a.id, facilityId: a.facilityId, accessionId: a.accessionId, inApp, messaged },
      });
      return "PATIENT_TOLD" as const;
    });
    if (!done) continue;
    if (done === "ESCALATED") escalated += 1; else patientsTold += 1;
    await recordAuditEvent(done === "ESCALATED" ? "lab.criticalAlertEscalated" : "lab.criticalAlertPatientTold", null, { alertId: a.id, accessionId: a.accessionId }, { facilityId: a.facilityId, patientId: a.patientId });
  }
  return { escalated, patientsTold };
}
