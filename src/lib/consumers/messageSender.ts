import { prisma } from "@/lib/db";
import type { DomainEventConsumer } from "@/lib/events/consumers";
import { queuePersonNotificationTx } from "@/lib/person/notifications";
import { queueForFacilityPatientTx, queueForPersonTx, sendQueuedMessage } from "@/lib/messaging/queue";

/**
 * message-sender (docs/MESSAGING_DESIGN.md §2, §6): delivery after the commit, never in the business transaction.
 *
 *   DocumentGenerated (a prescription at a CLINIC)  → the patient is told: in the app (PRESCRIPTION_READY, if the
 *                                                     record is linked to their account) and on their opted-in
 *                                                     channel (RX_READY with a token link to that one prescription).
 *                                                     Once per visit: a reprint tells no one again.
 *   PersonMessageQueued / FacilityMessageQueued      → send it (sendQueuedMessage: re-checks the opt-in, falls back
 *                                                     to SMS once, records the outcome).
 * Hospital OS documents are untouched: only a facility of kind CLINIC is read here.
 * Idempotent: a redelivered event finds the visit already told, or the message no longer QUEUED.
 */
export const messageSender: DomainEventConsumer = {
  name: "message-sender",
  handles: ["DocumentGenerated", "PersonMessageQueued", "FacilityMessageQueued"],
  async handle(event) {
    const p = event.payload as Record<string, unknown>;
    if (event.eventType === "PersonMessageQueued" || event.eventType === "FacilityMessageQueued") {
      await sendQueuedMessage(String(p.messageId));
      return;
    }
    if (p.documentType !== "prescription" || p.isDraft || !event.facilityId || typeof p.encounterId !== "string") return;
    const facility = await prisma.facility.findUnique({ where: { id: event.facilityId }, select: { kind: true } });
    if (facility?.kind !== "CLINIC") return;
    const documentId = String(p.documentId);
    const patientId = String(p.patientId);
    const encounterId = p.encounterId;
    const told = await prisma.outboundMessage.findFirst({ where: { template: "RX_READY", refs: { path: ["encounterId"], equals: encounterId } }, select: { id: true } });
    const link = await prisma.personPatientLink.findFirst({ where: { patientId, facilityId: event.facilityId, status: "ACTIVE" }, select: { personId: true } });
    const facilityId = event.facilityId;
    await prisma.$transaction(async (tx) => {
      if (link) await queuePersonNotificationTx(tx, { personId: link.personId, kind: "PRESCRIPTION_READY", dedupeKey: `PRESCRIPTION_READY:${encounterId}` });
      if (told) return;
      const refs = { documentId, facilityId, encounterId };
      if (link) await queueForPersonTx(tx, { personId: link.personId, template: "RX_READY", refs });
      else await queueForFacilityPatientTx(tx, { facilityId, patientId, template: "RX_READY", refs });
    });
  },
};
