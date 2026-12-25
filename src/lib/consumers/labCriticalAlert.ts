import type { DomainEventConsumer } from "@/lib/events/consumers";
import { raiseCriticalAlert } from "@/lib/lab/criticalAlerts";

/**
 * lab-critical-alert (docs/LAB_DESIGN.md §8): a critical value on a doctor's requisition alerts the ordering doctor at
 * the ordering clinic, after the release commits: a CRITICAL staff notification in the app and, on the doctor's own
 * WhatsApp/SMS opt-in, a notice with no clinical content; and the alert that escalates if nobody acknowledges it in 15
 * minutes (src/lib/lab/criticalAlerts.ts). No value, no test name anywhere outside the visit. Idempotent on the
 * accession.
 */
export const labCriticalAlert: DomainEventConsumer = {
  name: "lab-critical-alert",
  handles: ["LabCriticalValueRaised"],
  async handle(event) {
    const p = event.payload as { accessionId: string; requisitionId?: string };
    if (!p.requisitionId) return;
    await raiseCriticalAlert({ accessionId: p.accessionId, requisitionId: p.requisitionId });
  },
};
