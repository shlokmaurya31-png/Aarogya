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
 *   CP-F  the pilot kit: the demo clinic (platform staff only; synthetic; nothing sent; no lab orders; never in the
 *         pilot figures; a reset retires the old login), the first-run checklist (gone when done), "Send feedback"
 *         (a support ticket, the masked picture kept, its size and type checked), the pilot figures (aggregates,
 *         "<5"), and the getting-started sheet from the clinic's own set-up.
 *   CP-D  labs: a collection centre in the lab's organisation; an accession routed to it; collected there with barcode
 *         labels (one per sample, Code 128); sent on a dispatch list (UHIDs, never names); received at the lab only
 *         once dispatched, by scanning a label (or typing it), closing the item and the dispatch, each evented; another
 *         lab can't. A released result amended: a new version with its reason, the original kept SUPERSEDED, the
 *         report re-issued AMENDED (the earlier PDF kept), the patient and ordering doctor told, a newly critical value
 *         raising the critical alert; audited.
 */
import "./lib/gateBootstrap";
process.env.SMS_PROVIDER = "outbox";
process.env.WHATSAPP_PROVIDER = "mock";
import { prisma } from "../src/lib/db";
import { labCatalogue } from "../src/lib/lab/setup";
import { orderLabTests, acceptRequisition, markClinicLabAlertRead, clinicLabAlerts } from "../src/lib/lab/orders";
import { accessionView, markCollected, receiveSamples, enterLabResults, releaseAccession, amendLabResult } from "../src/lib/lab/results";
import { addCollectionCentre, addCentreStaff, routeToCentre, centreQueue, centreCollect, createDispatch, receiveByCode, accessionLabels, incomingDispatches, type CentreContext } from "../src/lib/lab/centres";
import { code128Values } from "../src/lib/lab/barcode";
import { PDFDocument } from "pdf-lib";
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
import { resetDemoClinic } from "../src/lib/clinic/demo";
import { clinicPilotState } from "../src/lib/clinic/pilotState";
import { sendFeedback } from "../src/lib/clinic/feedback";
import { gettingStarted } from "../src/lib/clinic/gettingStarted";
import { signPrescription } from "../src/lib/clinic/prescriptions";
import { labsForOrdering } from "../src/lib/lab/orders";
import { pilotMetrics } from "../src/lib/platform/pilotMetrics";
import { verifyPassword } from "../src/lib/auth/password";
import type { ConsoleActor } from "../src/lib/platform/access";
import type { PlatformRole } from "@prisma/client";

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

  /** A doctor's order at `clinic`, accepted by the lab (not yet collected). */
  async function acceptedOrder(clinic: { userId: string; facilityId: string }, patientId: string) {
    const D = await clinicCtx(clinic.userId, clinic.facilityId);
    const tok = await registerWalkIn(D, { patientId });
    const vis = await startVisit(D, { tokenId: tok.tokenId });
    const req = await orderLabTests(D, vis.encounterId, { labFacilityId: L.facilityId, catalogTestIds: [fbs.id] });
    return { D, ...(await acceptRequisition(T, req.id)), encounterId: vis.encounterId };
  }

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

  // ── CP-D: a collection centre, its labels, its dispatch and the lab's receipt by scan.
  report("CP-D: only the lab's admin adds a centre", await refused(addCollectionCentre(T, { name: `Centre ${tag}`, city: "New Delhi", pincode: "110017" })));
  const { centreFacilityId } = await addCollectionCentre(P, { name: `Saket Centre ${tag}`, city: "New Delhi", pincode: "110017" });
  const centreF = await prisma.facility.findUniqueOrThrow({ where: { id: centreFacilityId } });
  const labF = await prisma.facility.findUniqueOrThrow({ where: { id: L.facilityId } });
  report("CP-D: the centre is a COLLECTION_CENTRE in the lab's organisation, routed to the lab (LabCentreAdded)", centreF.kind === "COLLECTION_CENTRE" && centreF.organizationId === labF.organizationId && (await prisma.labRoute.findUnique({ where: { centreFacilityId } }))?.labFacilityId === L.facilityId && (await facilityEvents(L.facilityId, "LabCentreAdded")).length === 1);
  const phleb = await labStaff(L.facilityId);
  await addCentreStaff(P, centreFacilityId, { email: phleb.email });
  const outsider = await clinicStaff(c1.facilityId);
  report("CP-D: someone outside the lab's team can't be put at the centre", await refused(addCentreStaff(P, centreFacilityId, { email: outsider.email })));
  const C: CentreContext = { ...(await labCtx(phleb.userId, L.facilityId)), facilityId: centreFacilityId, facilityAdmin: false, centreFacilityId, labFacilityId: L.facilityId };
  const L2 = await labWithPathologist(v, `Other Pilot Lab ${tag}`);
  const P2 = await labCtx(L2.userId, L2.facilityId);
  const otherCentre = await addCollectionCentre(P2, { name: `Other Centre ${tag}`, city: "New Delhi", pincode: "110019" });
  const C2: CentreContext = { ...P2, facilityId: otherCentre.centreFacilityId, facilityAdmin: false, centreFacilityId: otherCentre.centreFacilityId, labFacilityId: L2.facilityId };

  const DP = await linkedPatient(c1.facilityId);
  const patientName = (await prisma.patient.findUniqueOrThrow({ where: { id: DP.patientId } })).fullName;
  const r1 = await acceptedOrder(c1, DP.patientId);
  report("CP-D: the lab can't route to another lab's centre", await refused(routeToCentre(T, r1.accessionId, { centreFacilityId: otherCentre.centreFacilityId })));
  await routeToCentre(T, r1.accessionId, { centreFacilityId });
  report("CP-D: routed to the centre (LabAccessionRouted)", (await prisma.labAccession.findUniqueOrThrow({ where: { id: r1.accessionId } })).collectionFacilityId === centreFacilityId && (await facilityEvents(L.facilityId, "LabAccessionRouted")).length === 1);
  report("CP-D: it is in the centre's queue, and not in another centre's", (await centreQueue(C)).accessions.some((a) => a.id === r1.accessionId) && !(await centreQueue(C2)).accessions.some((a) => a.id === r1.accessionId));
  report("CP-D: nothing is sent before it is collected", await refused(createDispatch(C, { accessionIds: [r1.accessionId] })));
  await centreCollect(C, r1.accessionId);
  const specimen = await prisma.specimen.findFirstOrThrow({ where: { encounterId: (await prisma.labAccession.findUniqueOrThrow({ where: { id: r1.accessionId } })).encounterId } });
  const pdf = await accessionLabels({ labFacilityId: L.facilityId, centreFacilityId, userId: phleb.userId, auditFacilityId: centreFacilityId }, r1.accessionId);
  const labels = await PDFDocument.load(pdf);
  report("CP-D: one 50 × 25 mm barcode label per sample, its code encodable in Code 128", labels.getPageCount() === 1 && Math.round(labels.getPage(0).getWidth() / (72 / 25.4)) === 50 && code128Values(specimen.accessionNumber).length === specimen.accessionNumber.length + 2);
  report("CP-D: another lab's centre can't print them", await refused(accessionLabels({ labFacilityId: L2.facilityId, centreFacilityId: otherCentre.centreFacilityId, userId: L2.userId, auditFacilityId: otherCentre.centreFacilityId }, r1.accessionId)));
  report("CP-D: the lab can't receive it before the centre sends it", await refused(receiveByCode(T, { code: specimen.accessionNumber, via: "SCAN" })) && await refused(receiveSamples(T, r1.accessionId)));
  const list = await createDispatch(C, { accessionIds: [r1.accessionId] });
  report("CP-D: the dispatch list carries the UHID and the sample codes, never the name (SampleDispatchSent)", list.items.length === 1 && list.items[0].samples.some((x) => x.code === specimen.accessionNumber) && !!list.items[0].uhid && !JSON.stringify(list).includes(patientName) && (await facilityEvents(centreFacilityId, "SampleDispatchSent")).length === 1);
  report("CP-D: it is sent once", await refused(createDispatch(C, { accessionIds: [r1.accessionId] })));
  report("CP-D: the lab sees the dispatch on its way", (await incomingDispatches(T)).dispatches.some((d) => d.id === list.id));
  report("CP-D: another lab can't receive it by its code", await refused(receiveByCode(await labCtx(L2.userId, L2.facilityId), { code: specimen.accessionNumber, via: "TYPED" })));
  const got = await receiveByCode(T, { code: specimen.accessionNumber.toLowerCase(), via: "SCAN" });
  const recvEv = (await facilityEvents(L.facilityId, "SampleReceived")).find((e) => (e.payload as { accessionId: string }).accessionId === r1.accessionId);
  report("CP-D: scanning the label receives the sample (SampleReceived via SCAN), and the order is in progress", got.received === 1 && (recvEv?.payload as { via: string } | undefined)?.via === "SCAN" && (await prisma.specimen.findUniqueOrThrow({ where: { id: specimen.id } })).status === "ACCEPTED");
  report("CP-D: the item and the dispatch are received (SampleDispatchReceived)", got.dispatchComplete && (await prisma.sampleDispatch.findUniqueOrThrow({ where: { id: list.id } })).status === "RECEIVED" && (await facilityEvents(L.facilityId, "SampleDispatchReceived")).length === 1);
  report("CP-D: a second scan is refused, and the centre no longer sees it", await refused(receiveByCode(T, { code: specimen.accessionNumber, via: "SCAN" })) && !(await centreQueue(C)).accessions.some((a) => a.id === r1.accessionId) && await refused(centreCollect(C, r1.accessionId)));
  report("CP-D: labels and receipt are audited", (await prisma.auditEvent.count({ where: { type: "lab.labelsPrinted", detail: { path: ["accessionId"], equals: r1.accessionId } } })) === 1 && (await auditOf("lab.sampleReceived", r1.accessionId)) === 1);

  // ── CP-D: amending a released result.
  const view1 = await accessionView(T, r1.accessionId);
  await enterLabResults(T, r1.accessionId, { values: view1.tests.map((t) => ({ orderId: t.orderId, value: "96" })) });
  report("CP-D: an unreleased result isn't amended", await refused(amendLabResult(P, r1.accessionId, { orderId: view1.tests[0].orderId, value: "98", reason: "Transcription error" })));
  await releaseAccession(P, r1.accessionId);
  await drain();
  const before = await prisma.labAccession.findUniqueOrThrow({ where: { id: r1.accessionId } });
  const original = await prisma.labResult.findFirstOrThrow({ where: { labOrderId: view1.tests[0].orderId, isCurrent: true } });
  report("CP-D: the same value, or no reason, is refused", await refused(amendLabResult(P, r1.accessionId, { orderId: view1.tests[0].orderId, value: "96", reason: "Transcription error" })) && await refused(amendLabResult(P, r1.accessionId, { orderId: view1.tests[0].orderId, value: "98", reason: "" })));
  const am = await amendLabResult(P, r1.accessionId, { orderId: view1.tests[0].orderId, value: "480", reason: "Transcription error: the analyser printed 480" });
  await drain();
  const orig2 = await prisma.labResult.findUniqueOrThrow({ where: { id: original.id } });
  const amRow = await prisma.labResult.findUniqueOrThrow({ where: { id: am.resultId } });
  report("CP-D: a new version, current and AMENDED with its reason; the original kept unchanged, SUPERSEDED", amRow.isCurrent && amRow.status === "AMENDED" && amRow.version === 2 && amRow.previousVersionId === original.id && amRow.amendedReason?.startsWith("Transcription") === true && !orig2.isCurrent && orig2.status === "SUPERSEDED" && orig2.value === "96");
  const after = await prisma.labAccession.findUniqueOrThrow({ where: { id: r1.accessionId } });
  const newDoc = await prisma.clinicalDocument.findUniqueOrThrow({ where: { id: after.documentId! } });
  report("CP-D: the report is re-issued AMENDED, the earlier PDF still stored", after.amendments === 1 && after.documentId !== before.documentId && /AMENDED/.test(newDoc.title) && !!(await prisma.clinicalDocument.findUnique({ where: { id: before.documentId! } })));
  const benchView = await accessionView(T, r1.accessionId);
  report("CP-D: the bench shows the amended value with the superseded one", benchView.amendments === 1 && benchView.tests[0].result?.value === "480" && benchView.tests[0].superseded.some((x) => x.value === "96"));
  report("CP-D: LabReportAmended, and the amendment is audited", (await facilityEvents(L.facilityId, "LabReportAmended")).some((e) => (e.payload as { accessionId: string }).accessionId === r1.accessionId) && (await auditOf("lab.resultAmended", r1.accessionId)) === 1);
  report("CP-D: the patient is told, without the value or the reason", await (async () => { const n = await prisma.personNotification.findFirst({ where: { personId: DP.personId, kind: "LAB_REPORT_AMENDED" } }); return !!n && !/480|96|Transcription/.test(`${n.title} ${n.body}`); })());
  const docAlerts = await clinicLabAlerts(D1);
  const amendedAlert = docAlerts.alerts.find((x) => x.kind === "AMENDED");
  report("CP-D: the ordering doctor is told in the app", !!amendedAlert && amendedAlert.href === `/clinic/visit/${r1.encounterId}`);
  report("CP-D: a newly critical value raises the critical alert", after.critical && (await prisma.labCriticalAlert.findUnique({ where: { accessionId: r1.accessionId } }))?.status === "OPEN");
  await markClinicLabAlertRead(D1, amendedAlert!.id);
  report("CP-D: opening the amendment notice isn't acknowledging the critical alert", (await prisma.labCriticalAlert.findUniqueOrThrow({ where: { accessionId: r1.accessionId } })).status === "OPEN");

  // ── CP-F: the demo clinic.
  async function consoleMember(role: PlatformRole): Promise<ConsoleActor> {
    const u = await prisma.user.create({ data: { email: `cp-console-${role.toLowerCase()}-${tag}@verify.aarogya`, passwordHash: "x", role: "AAROGYA_ADMIN", displayName: `Console ${role}` } });
    const m = await prisma.platformMember.create({ data: { userId: u.id, role } });
    return { userId: u.id, role, memberId: m.id, email: u.email, displayName: u.displayName };
  }
  const viewer = await consoleMember("PLATFORM_VIEWER");
  const admin = await consoleMember("PLATFORM_ADMIN");
  report("CP-F: a console viewer can't reset the demo clinic", await refused(resetDemoClinic(viewer)));
  const before0 = await pilotMetrics();
  const demo1 = await resetDemoClinic(admin);
  await drain();
  const demoFac = await prisma.facility.findUniqueOrThrow({ where: { id: demo1.facilityId }, select: { organizationId: true, dataClassification: true, organization: { select: { demo: true } } } });
  const demoUser = await prisma.user.findUniqueOrThrow({ where: { email: demo1.email }, select: { id: true, passwordHash: true } });
  const demoDoctor = await prisma.doctorProfile.findUniqueOrThrow({ where: { userId: demoUser.id }, select: { listed: true } });
  report("CP-F: the reset makes a demo organisation of its own, its data marked synthetic, its doctor never listed", demoFac.organization?.demo === true && demoFac.dataClassification === "SYNTHETIC" && demoDoctor.listed === false && (await prisma.facility.count({ where: { organizationId: demoFac.organizationId } })) === 1);
  report("CP-F: the demo login works with the password shown once", await verifyPassword(demo1.password, demoUser.passwordHash));
  report("CP-F: five synthetic patients, three with a signed prescription", (await prisma.patient.count({ where: { facilityId: demo1.facilityId } })) === 5 && (await facilityEvents(demo1.facilityId, "PrescriptionSigned")).length === 3);
  report("CP-F: DemoClinicReset, and the console action recorded", (await facilityEvents(demo1.facilityId, "DemoClinicReset")).length === 1 && (await prisma.platformAuditLog.count({ where: { action: "demo.reset", targetId: demoFac.organizationId! } })) === 1);
  report("CP-F: nothing from the demo clinic is sent to anyone", (await prisma.outboundMessage.count({ where: { facilityId: demo1.facilityId, status: { in: ["SENT", "QUEUED"] } } })) === 0);
  const DD = await clinicCtx(demoUser.id, demo1.facilityId);
  report("CP-F: the demo clinic shows as demo (the banner) with no checklist (its steps are done)", (await clinicPilotState(DD)).demo && (await clinicPilotState(DD)).checklist === null);
  const demoVisit = await prisma.encounter.findFirstOrThrow({ where: { facilityId: demo1.facilityId } });
  report("CP-F: the demo clinic lists no labs and can't order from one", (await labsForOrdering(demo1.facilityId)).labs.length === 0 && await refused(orderLabTests(DD, demoVisit.id, { labFacilityId: L.facilityId, catalogTestIds: [fbs.id] })));
  report("CP-F: the demo clinic is never in the pilot figures", JSON.stringify((({ generatedAt: _g, ...m }) => m)(await pilotMetrics())) === JSON.stringify((({ generatedAt: _g, ...m }) => m)(before0)));
  const demo2 = await resetDemoClinic(admin);
  const oldUser = await prisma.user.findUniqueOrThrow({ where: { id: demoUser.id }, select: { passwordHash: true } });
  report("CP-F: a second reset retires the first: its login's password no longer works, its membership suspended", demo2.retiredClinics >= 1 && !(await verifyPassword(demo1.password, oldUser.passwordHash)) && (await prisma.facilityMembership.count({ where: { facilityId: demo1.facilityId, status: "ACTIVE" } })) === 0 && demo2.email !== demo1.email);

  // ── CP-F: the first-run checklist.
  const fresh = await clinicWithDoctor(v);
  const F = await clinicCtx(fresh.userId, fresh.facilityId);
  const st0 = await clinicPilotState(F);
  const step = (st: typeof st0, k: string) => st.checklist?.find((x) => x.step === k)?.done;
  report("CP-F: a new clinic's checklist: profile, timings and fee done at set-up; no patient or prescription yet", !st0.demo && step(st0, "profile") === true && step(st0, "timings") === true && step(st0, "fees") === true && step(st0, "firstPatient") === false && step(st0, "firstPrescription") === false);
  const ftok = await registerWalkIn(F, { fullName: "Pilot Firstpatient", sex: "FEMALE", ageYears: 40, phone: "9000011111" });
  report("CP-F: the first walk-in ticks the first patient", step(await clinicPilotState(F), "firstPatient") === true);
  const fvis = await startVisit(F, { tokenId: ftok.tokenId });
  await signPrescription(F, fvis.encounterId, { lines: [{ inn: "Paracetamol", strength: "500 mg", form: "TAB", dose: "1", frequency: "TDS", days: 3, timing: "AFTER_FOOD" }] });
  report("CP-F: the first prescription completes it, and the checklist is gone", (await clinicPilotState(F)).checklist === null);

  // ── CP-F: Send feedback.
  const desk = await clinicStaff(fresh.facilityId);
  const DK = await clinicCtx(desk.userId, fresh.facilityId);
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082", "hex");
  const fb = await sendFeedback(DK, { text: "The token screen is slow on my phone", screen: "/clinic", screenshot: `data:image/png;base64,${png.toString("base64")}` });
  const ticket = await prisma.supportTicket.findUniqueOrThrow({ where: { id: fb.ticketId }, include: { events: true } });
  const row = await prisma.clinicFeedback.findUniqueOrThrow({ where: { id: fb.feedbackId } });
  report("CP-F: feedback lands in the console's support queue (source CLINIC, tagged feedback), its text the first entry", ticket.source === "CLINIC" && ticket.tags.includes("feedback") && ticket.status === "OPEN" && ticket.events.some((e) => e.text === "The token screen is slow on my phone"));
  report("CP-F: the picture is kept with it, and ClinicFeedbackSent and the audit say a picture came", !!row.screenshot && Buffer.from(row.screenshot).equals(png) && row.screenshotType === "image/png" && (await facilityEvents(fresh.facilityId, "ClinicFeedbackSent")).some((e) => (e.payload as { screenshot: boolean }).screenshot) && (await prisma.auditEvent.count({ where: { type: "clinic.feedbackSent", detail: { path: ["feedbackId"], equals: fb.feedbackId } } })) === 1);
  report("CP-F: a picture that isn't a PNG or JPEG, or claims the wrong type, is refused", await refused(sendFeedback(DK, { text: "Another note", screenshot: `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}` })) && await refused(sendFeedback(DK, { text: "Another note", screenshot: `data:image/jpeg;base64,${png.toString("base64")}` })));
  report("CP-F: a picture over 600 KB, or no text, is refused", await refused(sendFeedback(DK, { text: "Big", screenshot: `data:image/png;base64,${Buffer.concat([png, Buffer.alloc(700 * 1024)]).toString("base64")}` })) && await refused(sendFeedback(DK, { text: "" })));
  report("CP-F: text alone is fine", (await sendFeedback(DK, { text: "Please add Hindi drug names" })).sent);

  // ── CP-F: the pilot figures and the getting-started sheet.
  const m = await pilotMetrics();
  const figures = Object.entries(m).filter(([k]) => k !== "generatedAt").map(([, f]) => f as { value: string; suppressed: boolean });
  report("CP-F: every pilot figure is an aggregate: a number, a rate or \"<5\", never an id", figures.length === 7 && figures.every((f) => /^(<5|\d+(\.\d)?%?)$/.test(f.value) && (f.value === "<5") === f.suppressed) && !JSON.stringify(m).includes(fresh.facilityId) && !JSON.stringify(m).includes(fresh.userId));
  const gs = await gettingStarted(fresh.facilityId);
  report("CP-F: the getting-started sheet is this clinic's: its name, phone, fee and timings in Hindi and English", gs.name.startsWith("Clinic ") && gs.phone === "+91 11 4000 0000" && gs.fee === "₹400" && gs.timings.en[0] === "Sun, Mon, Tue, Wed, Thu, Fri, Sat 00:00–24:00" && gs.timings.hi[0].startsWith("रवि, सोम"));

  await done();
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
