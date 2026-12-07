import type { DomainEventConsumer } from "@/lib/events/consumers";
import { prisma } from "@/lib/db";
import { createNotification } from "@/lib/hospital/notifications";

/**
 * lab-critical-alert (docs/LAB_DESIGN.md §7): a critical value on a doctor's requisition alerts the ordering doctor at
 * the ordering clinic (a CRITICAL staff notification, in the app), after the release commits. No value, no test name
 * in the title or body: the doctor opens the visit to see it (a logged read). Idempotent on the accession.
 */
export const labCriticalAlert: DomainEventConsumer = {
  name: "lab-critical-alert",
  handles: ["LabCriticalValueRaised"],
  async handle(event) {
    const p = event.payload as { accessionId: string; requisitionId?: string };
    if (!p.requisitionId) return;
    const r = await prisma.labRequisition.findUnique({ where: { id: p.requisitionId }, select: { facilityId: true, orderingStaffId: true, patientId: true, encounterId: true, labFacilityId: true } });
    if (!r) return;
    if (await prisma.notification.findFirst({ where: { sourceType: "LAB_ACCESSION", sourceId: p.accessionId, recipientStaffId: r.orderingStaffId }, select: { id: true } })) return;
    const lab = await prisma.facility.findUnique({ where: { id: r.labFacilityId }, select: { name: true } });
    await createNotification({
      facilityId: r.facilityId, recipientStaffId: r.orderingStaffId, type: "LAB_CRITICAL", category: "CLINICAL", priority: "CRITICAL",
      title: "Critical lab result", body: `${lab?.name ?? "A lab"} has released a report with a critical value. Open the visit to see it.`,
      linkHref: `/clinic/visit/${r.encounterId}`, patientId: r.patientId, encounterId: r.encounterId, sourceType: "LAB_ACCESSION", sourceId: p.accessionId,
    });
  },
};
