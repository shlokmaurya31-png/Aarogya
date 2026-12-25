import { noStrength } from "@/lib/medicines/doseText";
import type { PersonNotificationKind } from "@prisma/client";
import { prisma } from "@/lib/db";
import { NotFoundError } from "@/lib/auth/rbac";
import { recordAuditEvent } from "@/lib/auth/audit";
import { requireOwnedPerson } from "@/lib/person/access";
import { proxyProfiles, requireProxy } from "@/lib/household/grants";
import { logProxy, memberRecords } from "@/lib/household/proxy";
import { getStorageAdapter } from "@/lib/storage";
import { appNow } from "@/lib/time/clock";
import { myReminders } from "@/lib/reminders/reminders";

/**
 * Patient experience — the home and the prescriptions view (docs/PATIENT_EXPERIENCE_DESIGN.md §2–§4). Person-level:
 * the owner's own Person, or a member's through the access resolver (requireProxy: VIEW, and the grant's categories:
 * PRESCRIPTIONS for prescriptions), each proxy read logged in the member's access log.
 *
 * "New for you" is the person's own notices of things that happened to their record, each clearing when opened. No
 * engagement tricks: nothing is invented to bring them back.
 */
const NEW_FOR_YOU: PersonNotificationKind[] = ["PRESCRIPTION_READY", "ABDM_RECORDS_ARRIVED", "ACCESS_REQUESTED", "BILL_READY", "DOCUMENTS_REQUESTED", "CHECKIN_OPEN", "INSURANCE_UPDATE", "LAB_REPORT_READY", "LAB_CRITICAL", "LAB_CONTACT_DOCTOR", "FAMILY_REPORT_READY", "LAB_REPORT_AMENDED"];
const HREF: Partial<Record<PersonNotificationKind, string>> = {
  PRESCRIPTION_READY: "/patient/prescriptions", ABDM_RECORDS_ARRIVED: "/patient/hospital-records", ACCESS_REQUESTED: "/patient/share",
  BILL_READY: "/patient/billing", DOCUMENTS_REQUESTED: "/patient/insurance", CHECKIN_OPEN: "/patient/checkin", INSURANCE_UPDATE: "/patient/insurance",
  LAB_REPORT_READY: "/patient/labs", LAB_CRITICAL: "/patient/labs", LAB_CONTACT_DOCTOR: "/patient/labs", FAMILY_REPORT_READY: "/patient/labs", LAB_REPORT_AMENDED: "/patient/labs",
};

export async function personHome(userId: string) {
  const personId = await requireOwnedPerson(userId);
  const person = await prisma.person.findUniqueOrThrow({ where: { id: personId }, select: { displayName: true } });
  const since = new Date(appNow().getTime() - 30 * 86_400_000);
  const notes = await prisma.personNotification.findMany({ where: { personId, kind: { in: NEW_FOR_YOU }, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 20 });
  const seen = new Set((await prisma.personNoticeSeen.findMany({ where: { personId, notificationId: { in: notes.map((n) => n.id) } }, select: { notificationId: true } })).map((s) => s.notificationId));
  const reminders = await myReminders(userId);
  return {
    name: person.displayName,
    members: (await proxyProfiles(userId)).map((m) => ({ personId: m.personId, name: m.name, permissions: m.permissions, categories: m.categories })),
    newForYou: notes.filter((n) => !seen.has(n.id)).map((n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, at: n.createdAt.toISOString(), href: HREF[n.kind] ?? "/patient" })),
    today: reminders.reminders.flatMap((r) => r.today.filter((d) => d.status === "SENT" || d.status === "DUE").map((d) => ({ doseId: d.id, dueAt: d.dueAt, medicine: r.medicine?.name ?? "", forName: r.forSelf ? null : r.forName }))),
  };
}

/** A card clears when opened: the person's own notice only. */
export async function markNoticeSeen(userId: string, notificationId: string) {
  const personId = await requireOwnedPerson(userId);
  const n = await prisma.personNotification.findUnique({ where: { id: notificationId }, select: { personId: true } });
  if (!n || n.personId !== personId) throw new NotFoundError();
  await prisma.personNoticeSeen.upsert({ where: { notificationId }, create: { notificationId, personId }, update: {} });
  return { seen: true };
}

/** Whose prescriptions: the owner's, or a member's with VIEW and PRESCRIPTIONS (logged). */
async function prescriptionSubject(userId: string, memberPersonId?: string | null) {
  const own = await requireOwnedPerson(userId);
  if (!memberPersonId || memberPersonId === own) return { personId: own, proxy: null };
  const p = await requireProxy(userId, memberPersonId, "VIEW");
  if (!p.categories.includes("PRESCRIPTIONS")) throw new NotFoundError();
  return { personId: memberPersonId, proxy: p };
}

/**
 * Every prescription with its clinic or hospital and doctor: the lines as written (the medicine's name never
 * translated; the screen writes frequency and timing out in the reader's language), and its PDF when there is one.
 */
export async function personPrescriptions(userId: string, memberPersonId?: string | null) {
  const s = await prescriptionSubject(userId, memberPersonId);
  const { patientIds } = await memberRecords(s.personId);
  if (s.proxy) await logProxy(s.proxy, userId, "VIEW_PRESCRIPTIONS");
  if (!patientIds.length) return { prescriptions: [] };
  const orders = await prisma.medicationOrder.findMany({
    where: { patientId: { in: patientIds }, status: { notIn: ["CANCELLED"] } }, orderBy: { orderedAt: "desc" }, take: 300,
    select: { id: true, encounterId: true, drugName: true, genericName: true, strength: true, dose: true, frequency: true, durationDays: true, timing: true, specialInstructions: true, orderedAt: true, status: true, orderedBy: { select: { user: { select: { displayName: true } } } }, encounter: { select: { facility: { select: { name: true, kind: true } } } } },
  });
  const docs = await prisma.clinicalDocument.findMany({ where: { encounterId: { in: [...new Set(orders.map((o) => o.encounterId))] }, type: "PRESCRIPTION", status: "CURRENT", accessPolicy: "PATIENT_VISIBLE" }, select: { id: true, encounterId: true }, orderBy: { createdAt: "desc" } });
  const byVisit = new Map<string, { visitId: string; at: string; facility: string; facilityKind: string; doctor: string; documentId: string | null; lines: unknown[] }>();
  for (const o of orders) {
    const v = byVisit.get(o.encounterId) ?? { visitId: o.encounterId, at: o.orderedAt.toISOString(), facility: o.encounter.facility.name, facilityKind: o.encounter.facility.kind ?? "HOSPITAL", doctor: o.orderedBy.user?.displayName ?? "", documentId: docs.find((d) => d.encounterId === o.encounterId)?.id ?? null, lines: [] };
    v.lines.push({ orderId: o.id, name: o.genericName ?? o.drugName, brand: o.genericName && o.genericName !== o.drugName ? o.drugName : null, strength: o.strength, noStrength: noStrength(o), dose: o.dose, frequency: o.frequency, days: o.durationDays, timing: o.timing, instructions: o.specialInstructions, active: o.status === "ACTIVE" });
    byVisit.set(o.encounterId, v);
  }
  return { prescriptions: [...byVisit.values()] };
}

/** A prescription's PDF (a short-lived link): the owner's, or a member's with VIEW and PRESCRIPTIONS (logged). */
export async function prescriptionPdf(userId: string, documentId: string, memberPersonId?: string | null) {
  const s = await prescriptionSubject(userId, memberPersonId);
  const { patientIds } = await memberRecords(s.personId);
  const d = await prisma.clinicalDocument.findUnique({ where: { id: documentId }, select: { id: true, patientId: true, type: true, status: true, accessPolicy: true, storageRef: true } });
  if (!d || !d.patientId || !patientIds.includes(d.patientId) || d.type !== "PRESCRIPTION" || d.status !== "CURRENT" || d.accessPolicy !== "PATIENT_VISIBLE" || !d.storageRef) throw new NotFoundError();
  if (s.proxy) await logProxy(s.proxy, userId, "DOWNLOAD_PRESCRIPTION", { documentId: d.id });
  await recordAuditEvent("patient.prescriptionDownloaded", userId, { documentId: d.id, proxy: !!s.proxy });
  const { url } = await getStorageAdapter().signedDownloadUrl(d.storageRef, 300);
  return { downloadUrl: url };
}

/**
 * Clinic pilot (f): how many people opened a notice of this kind in the window: one number for the console's pilot
 * figures (it never sees who).
 */
export async function peopleWhoOpened(kind: "PRESCRIPTION_READY", since: Date): Promise<number> {
  const seen = await prisma.personNoticeSeen.groupBy({ by: ["personId"], where: { seenAt: { gte: since }, notificationId: { in: (await prisma.personNotification.findMany({ where: { kind, createdAt: { gte: since } }, select: { id: true }, take: 50_000 })).map((n) => n.id) } } });
  return seen.length;
}
