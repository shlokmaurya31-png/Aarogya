/**
 * Clinic pilot readiness (AGENTS.md; the "Clinic pilot readiness" PR): one gate per item, against the real services
 * on aarogya_verify. Timings run on the app clock (`now` passed to the sweeps), never by waiting.
 *
 *   CP-B  critical lab alerts: the ordering doctor in the app and, on their own opt-in, by a no-content WhatsApp/SMS
 *         ("A critical result needs your attention. Open Aarogya."); acknowledged by opening it; not acknowledged in 15
 *         minutes: escalated once to another doctor at the clinic, or, with none, the patient is told to contact their
 *         doctor (in the app and on their channel, no test or value); each step evented and audited; nobody else can
 *         acknowledge; the staff opt-in needs a verified work phone and opting out wins at once.
 *   CP-C  a family member's report: each proxy with VIEW and LABS is told in the app and, on their opt-in, by
 *         WhatsApp/SMS, only "A report for a family member is ready." (no name, no detail); a proxy without LABS,
 *         without VIEW, or whose grant was revoked gets nothing.
 */
import "./lib/gateBootstrap";
process.env.SMS_PROVIDER = "outbox";
process.env.WHATSAPP_PROVIDER = "mock";
import { prisma } from "../src/lib/db";
import { labCatalogue } from "../src/lib/lab/setup";
import { orderLabTests, acceptRequisition, markClinicLabAlertRead, clinicLabAlerts } from "../src/lib/lab/orders";
import { accessionView, markCollected, receiveSamples, enterLabResults, releaseAccession } from "../src/lib/lab/results";
import { acknowledgeCriticalAlert, sweepCriticalAlerts, ESCALATE_AFTER_MS } from "../src/lib/lab/criticalAlerts";
import { registerWalkIn } from "../src/lib/clinic/queue";
import { startVisit } from "../src/lib/clinic/visit";
import { setStaffAlert, staffAlertSettings } from "../src/lib/clinic/alertPhone";
import { renderTemplate } from "../src/lib/messaging/templates";
import { appNow } from "../src/lib/time/clock";
import { drain, refused, reporter, sharer, tag } from "./lib/shareFixture";
import { verifiedPhone } from "./lib/householdFixture";
import { setOwnMessagingPreference } from "../src/lib/messaging/preferences";
import { clinicCtx, clinicStaff, clinicWithDoctor, linkedPatient, platformVerifier } from "./lib/clinicFixture";
import { labCtx, labStaff, labWithPathologist } from "./lib/labFixture";

const { report, done } = reporter();
const facilityEvents = (facilityId: string, type: string) => prisma.domainEventOutbox.findMany({ where: { facilityId, eventType: type } });
const auditOf = (type: string, accessionId: string) => prisma.auditEvent.count({ where: { type, detail: { path: ["accessionId"], equals: accessionId } } });

/** A verified work phone on a staff login, as /api/account/phones would leave it after the code. */
async function workPhone(userId: string, phone: string) {
  return prisma.loginPhone.create({ data: { userId, phone, status: "VERIFIED", verifiedAt: new Date() } });
}

async function main() {
  const v = await platformVerifier();
  const L = await labWithPathologist(v, `Pilot Lab ${tag}`);
  const tech = await labStaff(L.facilityId);
  const T = await labCtx(tech.userId, L.facilityId);
  const P = await labCtx(L.userId, L.facilityId);
  const fbs = (await labCatalogue(L.facilityId)).tests.find((t) => t.code.endsWith("-FBS"))!;

  /** A doctor's order at `clinic`, released by the lab with a critical value (FBS 480). */
  async function criticalOrder(clinic: { userId: string; facilityId: string }, patientId: string, value = "480") {
    const D = await clinicCtx(clinic.userId, clinic.facilityId);
    const tok = await registerWalkIn(D, { patientId });
    const vis = await startVisit(D, { tokenId: tok.tokenId });
    const req = await orderLabTests(D, vis.encounterId, { labFacilityId: L.facilityId, catalogTestIds: [fbs.id] });
    const acc = await acceptRequisition(T, req.id);
    await markCollected(T, acc.accessionId);
    await receiveSamples(T, acc.accessionId);
    const view = await accessionView(T, acc.accessionId);
    await enterLabResults(T, acc.accessionId, { values: view.tests.map((t) => ({ orderId: t.orderId, value })) });
    await releaseAccession(P, acc.accessionId);
    await drain();
    return { D, accessionId: acc.accessionId, encounterId: vis.encounterId };
  }

  // ── CP-B: the doctor's opt-in on their verified work phone.
  const c1 = await clinicWithDoctor(v, `Pilot Clinic One ${tag}`);
  const D1 = await clinicCtx(c1.userId, c1.facilityId);
  report("CP-B: opting into alerts without a verified work phone is refused", await refused(setStaffAlert(D1, { channel: "WHATSAPP", optedIn: true })));
  await workPhone(c1.userId, "+919811100001");
  const opted = await setStaffAlert(D1, { channel: "WHATSAPP", optedIn: true });
  report("CP-B: with one, the doctor opts into WhatsApp alerts (StaffAlertPreferenceChanged)", opted.channels.some((c) => c.channel === "WHATSAPP" && c.optedIn) && !!opted.phone?.endsWith("0001") && !opted.phone.includes("98111") && (await facilityEvents(c1.facilityId, "StaffAlertPreferenceChanged")).length === 1);
  report("CP-B: the doctor's own settings show the phone masked, never whole", !JSON.stringify(await staffAlertSettings(D1)).includes("9811100001"));

  // ── CP-B: a critical result on a solo doctor's order.
  const A = await linkedPatient(c1.facilityId);
  const raisedFrom = appNow();
  const o1 = await criticalOrder(c1, A.patientId);
  const a1 = await prisma.labCriticalAlert.findUniqueOrThrow({ where: { accessionId: o1.accessionId } });
  report("CP-B: the release raises an OPEN alert for the ordering doctor, due to escalate in 15 minutes", a1.status === "OPEN" && a1.orderingStaffId === c1.staffId && Math.abs(a1.escalateAfter.getTime() - a1.raisedAt.getTime() - ESCALATE_AFTER_MS) < 1000 && a1.raisedAt >= new Date(raisedFrom.getTime() - 1000));
  report("CP-B: LabCriticalAlertRaised, with the message queued, and audited", (await facilityEvents(c1.facilityId, "LabCriticalAlertRaised")).some((e) => (e.payload as { accessionId: string; messaged: boolean }).accessionId === o1.accessionId && (e.payload as { messaged: boolean }).messaged) && (await auditOf("lab.criticalAlertRaised", o1.accessionId)) === 1);
  const inApp = await clinicLabAlerts(D1);
  report("CP-B: the doctor's in-app alert is there, with no value in it", inApp.alerts.length === 1 && !JSON.stringify(inApp).includes("480"));
  const msg = await prisma.outboundMessage.findFirst({ where: { ownerType: "STAFF", recipientUserId: c1.userId, template: "STAFF_CRITICAL_ALERT" } });
  report("CP-B: the WhatsApp to the doctor is sent", msg?.status === "SENT" && msg.channel === "WHATSAPP" && msg.maskedTo === "******0001", `${msg?.status}`);
  report("CP-B: its text is exactly \"A critical result needs your attention. Open Aarogya.\" (no patient, test or value)", renderTemplate("STAFF_CRITICAL_ALERT", {}, "en", { base: "https://x" }) === "A critical result needs your attention. Open Aarogya.");
  report("CP-B: a second dispatch raises nothing more", (await drain(), (await prisma.labCriticalAlert.count({ where: { accessionId: o1.accessionId } })) === 1 && (await prisma.outboundMessage.count({ where: { ownerType: "STAFF", recipientUserId: c1.userId } })) === 1));

  // Not acknowledged; 14 minutes on, nothing; 16 minutes on, no other doctor here: the patient is told.
  const s14 = await sweepCriticalAlerts({ now: new Date(a1.raisedAt.getTime() + 14 * 60_000) });
  report("CP-B: at 14 minutes nothing escalates", s14.escalated === 0 && s14.patientsTold === 0 && (await prisma.labCriticalAlert.findUniqueOrThrow({ where: { id: a1.id } })).status === "OPEN");
  const s16 = await sweepCriticalAlerts({ now: new Date(a1.raisedAt.getTime() + 16 * 60_000) });
  const a1b = await prisma.labCriticalAlert.findUniqueOrThrow({ where: { id: a1.id } });
  report("CP-B: at 16 minutes, with no other doctor at the clinic, the patient is told (PATIENT_TOLD)", s16.patientsTold >= 1 && a1b.status === "PATIENT_TOLD" && !!a1b.patientToldAt);
  const told = await prisma.personNotification.findFirst({ where: { personId: A.personId, kind: "LAB_CONTACT_DOCTOR" } });
  report("CP-B: the patient's in-app notice asks them to contact their doctor, with no test or value", !!told && !/480|glucose|fbs/i.test(`${told.title} ${told.body}`));
  report("CP-B: LabCriticalAlertPatientTold, and audited", (await facilityEvents(c1.facilityId, "LabCriticalAlertPatientTold")).some((e) => (e.payload as { accessionId: string }).accessionId === o1.accessionId) && (await auditOf("lab.criticalAlertPatientTold", o1.accessionId)) === 1);
  const again = await sweepCriticalAlerts({ now: new Date(a1.raisedAt.getTime() + 30 * 60_000) });
  report("CP-B: a later sweep does nothing more for it", again.patientsTold === 0 && (await prisma.personNotification.count({ where: { personId: A.personId, kind: "LAB_CONTACT_DOCTOR" } })) === 1);

  // ── CP-B: a clinic with two doctors: acknowledged in time stops it; not acknowledged escalates once.
  const c2 = await clinicWithDoctor(v, `Pilot Clinic Two ${tag}`);
  const second = await clinicStaff(c2.facilityId, "DOCTOR");
  await workPhone(second.userId, "+919811100002");
  await setStaffAlert(await clinicCtx(second.userId, c2.facilityId), { channel: "SMS", optedIn: true });
  const B = await linkedPatient(c2.facilityId);
  const o2 = await criticalOrder(c2, B.patientId);
  const D2 = await clinicCtx(c2.userId, c2.facilityId);
  const S2 = await clinicCtx(second.userId, c2.facilityId);
  report("CP-B: the other doctor can't acknowledge an alert that isn't theirs (yet)", (await acknowledgeCriticalAlert(S2, o2.accessionId)) === null);
  const other = await clinicWithDoctor(v, `Pilot Clinic Other ${tag}`);
  report("CP-B: a doctor at another clinic can't acknowledge it", (await acknowledgeCriticalAlert(await clinicCtx(other.userId, other.facilityId), o2.accessionId)) === null);
  const n2 = (await clinicLabAlerts(D2)).alerts[0];
  await markClinicLabAlertRead(D2, n2.id);
  const a2 = await prisma.labCriticalAlert.findUniqueOrThrow({ where: { accessionId: o2.accessionId } });
  report("CP-B: the ordering doctor opening the alert acknowledges it (LabCriticalAlertAcknowledged, audited)", a2.status === "ACKNOWLEDGED" && a2.acknowledgedByStaffId === c2.staffId && (await facilityEvents(c2.facilityId, "LabCriticalAlertAcknowledged")).length === 1 && (await auditOf("lab.criticalAlertAcknowledged", o2.accessionId)) === 1);
  const s2 = await sweepCriticalAlerts({ now: new Date(a2.raisedAt.getTime() + 20 * 60_000) });
  report("CP-B: an acknowledged alert never escalates", s2.escalated === 0 && (await prisma.labCriticalAlert.findUniqueOrThrow({ where: { id: a2.id } })).status === "ACKNOWLEDGED");

  const o3 = await criticalOrder(c2, B.patientId);
  const a3 = await prisma.labCriticalAlert.findUniqueOrThrow({ where: { accessionId: o3.accessionId } });
  const s3 = await sweepCriticalAlerts({ now: new Date(a3.raisedAt.getTime() + 16 * 60_000) });
  const a3b = await prisma.labCriticalAlert.findUniqueOrThrow({ where: { id: a3.id } });
  report("CP-B: not acknowledged in 15 minutes: escalated to the clinic's other doctor (LabCriticalAlertEscalated, audited)", s3.escalated >= 1 && a3b.status === "ESCALATED" && a3b.escalatedToStaffId === second.staffId && (await facilityEvents(c2.facilityId, "LabCriticalAlertEscalated")).length === 1 && (await auditOf("lab.criticalAlertEscalated", o3.accessionId)) === 1);
  await drain();
  const toSecond = (await clinicLabAlerts(S2)).alerts;
  report("CP-B: the other doctor has the in-app alert, with no value", toSecond.length === 1 && !JSON.stringify(toSecond).includes("480"));
  const sms = await prisma.outboundMessage.findFirst({ where: { ownerType: "STAFF", recipientUserId: second.userId, template: "STAFF_CRITICAL_ALERT" } });
  report("CP-B: …and the SMS they opted into", sms?.status === "SENT" && sms.channel === "SMS", `${sms?.status}`);
  report("CP-B: the patient isn't told while a doctor has it", (await prisma.personNotification.count({ where: { personId: B.personId, kind: "LAB_CONTACT_DOCTOR" } })) === 0);
  await markClinicLabAlertRead(S2, toSecond[0].id);
  report("CP-B: the doctor it was escalated to acknowledges it by opening it", (await prisma.labCriticalAlert.findUniqueOrThrow({ where: { id: a3.id } })).acknowledgedByStaffId === second.staffId);
  const s3b = await sweepCriticalAlerts({ now: new Date(a3.raisedAt.getTime() + 60 * 60_000) });
  report("CP-B: it escalates once only", s3b.escalated === 0 && s3b.patientsTold === 0);

  // Opting out wins at once: a message queued before it is skipped.
  await setStaffAlert(S2, { channel: "SMS", optedIn: false });
  const o4 = await criticalOrder(c2, B.patientId);
  const a4 = await prisma.labCriticalAlert.findUniqueOrThrow({ where: { accessionId: o4.accessionId } });
  await sweepCriticalAlerts({ now: new Date(a4.raisedAt.getTime() + 16 * 60_000) });
  await drain();
  report("CP-B: after the other doctor opts out, the escalation reaches them in the app only", (await prisma.outboundMessage.count({ where: { ownerType: "STAFF", recipientUserId: second.userId } })) === 1 && (await clinicLabAlerts(S2)).alerts.length === 1);

  // ── CP-C: a family member's report reaches their proxies, by their rights.
  const member = await linkedPatient(c1.facilityId);
  const memberName = (await prisma.person.findUniqueOrThrow({ where: { id: member.personId } })).displayName;
  const withLabs = await sharer(), rxOnly = await sharer(), bookOnly = await sharer(), revoked = await sharer();
  await setOwnMessagingPreference(withLabs.userId, { channel: "WHATSAPP", optedIn: true }).catch(async () => {
    await verifiedPhone(withLabs.personId);
    await setOwnMessagingPreference(withLabs.userId, { channel: "WHATSAPP", optedIn: true });
  });
  const grant = (proxyPersonId: string, permissions: ("VIEW" | "BOOK")[], categories: ("LABS" | "PRESCRIPTIONS")[], status: "ACTIVE" | "REVOKED" = "ACTIVE") =>
    prisma.proxyGrant.create({ data: { memberPersonId: member.personId, proxyPersonId, basis: "MEMBER_CHOICE", status, grantedByPersonId: member.personId, permissions, categories, ...(status === "REVOKED" ? { revokedAt: new Date() } : {}) } });
  await grant(withLabs.personId, ["VIEW"], ["LABS", "PRESCRIPTIONS"]);
  await grant(rxOnly.personId, ["VIEW"], ["PRESCRIPTIONS"]);
  await grant(bookOnly.personId, ["BOOK"], ["LABS"]);
  await grant(revoked.personId, ["VIEW"], ["LABS"], "REVOKED");
  await drain();
  await criticalOrder(c1, member.patientId, "92");
  const famNotice = await prisma.personNotification.findFirst({ where: { personId: withLabs.personId, kind: "FAMILY_REPORT_READY" } });
  report("CP-C: the proxy with VIEW and LABS is told in the app", !!famNotice);
  report("CP-C: …with no name or detail in it", !!famNotice && !`${famNotice.title} ${famNotice.body}`.includes(memberName) && !/92|glucose|fbs|pilot lab/i.test(`${famNotice.title} ${famNotice.body}`));
  const famMsg = await prisma.outboundMessage.findFirst({ where: { personId: withLabs.personId, template: "FAMILY_REPORT_READY" } });
  report("CP-C: …and by the WhatsApp they opted into", famMsg?.status === "SENT" && famMsg.channel === "WHATSAPP", `${famMsg?.status}`);
  report("CP-C: the message is exactly \"A report for a family member is ready.\"", renderTemplate("FAMILY_REPORT_READY", {}, "en", { base: "https://x" }) === "A report for a family member is ready.");
  const nothing = async (personId: string) => (await prisma.personNotification.count({ where: { personId, kind: "FAMILY_REPORT_READY" } })) === 0 && (await prisma.outboundMessage.count({ where: { personId, template: "FAMILY_REPORT_READY" } })) === 0;
  report("CP-C: a proxy without LABS gets nothing", await nothing(rxOnly.personId));
  report("CP-C: a proxy without VIEW gets nothing", await nothing(bookOnly.personId));
  report("CP-C: a revoked proxy gets nothing", await nothing(revoked.personId));
  report("CP-C: the member is told as before", (await prisma.personNotification.count({ where: { personId: member.personId, kind: "LAB_REPORT_READY" } })) === 1);
  await drain();
  report("CP-C: a second dispatch tells nobody twice", (await prisma.personNotification.count({ where: { personId: withLabs.personId, kind: "FAMILY_REPORT_READY" } })) === 1);

  await done();
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
