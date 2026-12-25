/**
 * Labs — the services (docs/LAB_DESIGN.md), against Postgres, synthetic data only:
 *   LC1 set-up: a verified doctor only; the lab, its catalogue with prices and demo-marked ranges, AI off, LabSetUp;
 *       timed (the set-up budget is 10 minutes for a person; the service itself is seconds);
 *   LC2 a clinic doctor's requisition to a named lab; the lab's inbox shows demographics and tests, never history;
 *       another lab and another clinic are refused (not found);
 *   LC3 accepting makes the lab's own record linked to the Person, one LabOrder (LabOrderPlaced) and specimen per test;
 *   LC4 the bench: collect, receive, enter (flags only from the lab's own ranges), a pathologist's release in one
 *       transaction: LabReportReleased, requisition REPORTED, the person's notice, LabCriticalValueRaised; the signed
 *       report; the ordering doctor's CRITICAL alert (the consumer) with no value in it; the critical call recorded;
 *   LC5 the ordering doctor reads the results of that requisition only, logged (record-access log + person access log);
 *   LC6 a proxy with BOOK books for a parent (logged in the parent's access log); without BOOK, refused; home
 *       collection: the address sealed to its row (not readable on another row), opened only for the assigned
 *       phlebotomist, purged 30 days after collection; no key, refused;
 *   LC7 a self-requested critical result tells the person to see a doctor (LAB_CRITICAL), never the value;
 *   LC8 AI never writes: the lab's AI switch is off and no lab row carries an AI author.
 *
 * Usage: DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-postgres-lab-core.ts
 */
import "./lib/gateBootstrap";
process.env.SMS_PROVIDER = "outbox";
process.env.WHATSAPP_PROVIDER = "mock";
import { prisma } from "../src/lib/db";
import { setUpLab, labCatalogue, publicLabs } from "../src/lib/lab/setup";
import { orderLabTests, printRequisition, visitRequisitions, labInbox, acceptRequisition, bookLabTest, acceptBooking, declineRequisition, myLabBookings, myLabReport } from "../src/lib/lab/orders";
import { accessionView, markCollected, receiveSamples, enterLabResults, releaseAccession, recordCriticalCall, myCollectionsToday, purgeCollectionAddresses, labDashboard } from "../src/lib/lab/results";
import { openAddress } from "../src/lib/lab/address";
import { registerWalkIn } from "../src/lib/clinic/queue";
import { startVisit } from "../src/lib/clinic/visit";
import { signPrescription } from "../src/lib/clinic/prescriptions";
import { getStorageAdapter } from "../src/lib/storage";
import { pdfText } from "./lib/pdfText";
import { appNow } from "../src/lib/time/clock";
import { drain, eventsOf, notFound, refused, reporter, sharer, tag } from "./lib/shareFixture";
import { clinicCtx, clinicDoctor, clinicWithDoctor, linkedPatient, platformVerifier } from "./lib/clinicFixture";
import { labBody, labCtx, labStaff, labWithPathologist, tomorrowNine } from "./lib/labFixture";

const { report, done } = reporter();
const DIAGNOSIS = `Secret history ${tag}`;
const facilityEvents = (facilityId: string, type: string) => prisma.domainEventOutbox.findMany({ where: { facilityId, eventType: type } });

async function bench(ctx: Awaited<ReturnType<typeof labCtx>>, accessionId: string, values: Record<string, string>) {
  await markCollected(ctx, accessionId);
  await receiveSamples(ctx, accessionId);
  const view = await accessionView(ctx, accessionId);
  await enterLabResults(ctx, accessionId, { values: view.tests.map((t) => ({ orderId: t.orderId, value: values[t.name] ?? "1" })) });
}

async function main() {
  const v = await platformVerifier();

  // LC1 — set-up.
  const unverified = await clinicDoctor(v, { verify: false });
  report("LC1: an unverified doctor can't set up a lab", await refused(setUpLab(unverified.userId, labBody(`Nope ${tag}`))));
  const t0 = Date.now();
  const L = await labWithPathologist(v, `Lab One ${tag}`);
  const setupMs = Date.now() - t0;
  const cat = await labCatalogue(L.facilityId);
  report("LC1: set-up makes a LAB facility with the starter catalogue and prices", (await prisma.facility.findUniqueOrThrow({ where: { id: L.facilityId } })).kind === "LAB" && cat.tests.length === 10 && cat.tests.every((t) => (t.priceMinor ?? 0) > 0), `${cat.tests.length} tests`);
  const ranges = await prisma.labReferenceRange.findMany({ where: { catalogTest: { facilityId: L.facilityId } } });
  report("LC1: starter ranges are marked demo data, pending the pathologist", ranges.length > 0 && ranges.every((r) => r.isDemoData));
  report("LC1: AI is off for a new lab, and LabSetUp was emitted", (await prisma.facilityAiSwitch.findUniqueOrThrow({ where: { facilityId: L.facilityId } })).enabled === false && (await facilityEvents(L.facilityId, "LabSetUp")).length === 1);
  report("LC1: timed set-up (service) well inside the 10-minute budget", setupMs < 60_000, `${setupMs} ms`);
  const pub = await publicLabs("110016");
  report("LC1: the lab is listed with home collection for its pincode", pub.labs.some((l) => l.facilityId === L.facilityId && l.homeCollection && l.nabl));

  const tech = await labStaff(L.facilityId);
  const T = await labCtx(tech.userId, L.facilityId);
  const P = await labCtx(L.userId, L.facilityId);
  const L2 = await labWithPathologist(v, `Lab Two ${tag}`);
  const P2 = await labCtx(L2.userId, L2.facilityId);

  // LC2 — a clinic doctor orders from Lab One.
  const c = await clinicWithDoctor(v, `Lab Clinic ${tag}`);
  const D = await clinicCtx(c.userId, c.facilityId);
  const A = await linkedPatient(c.facilityId);
  const tok = await registerWalkIn(D, { patientId: A.patientId });
  const vis = await startVisit(D, { tokenId: tok.tokenId });
  await prisma.encounter.update({ where: { id: vis.encounterId }, data: { chiefComplaint: DIAGNOSIS } });
  await signPrescription(D, vis.encounterId, { lines: [{ inn: "Metformin", strength: "500 mg", form: "TAB", dose: "1", frequency: "BD", days: 30, timing: "AFTER_FOOD" }] });
  const fbs = cat.tests.find((t) => t.code.endsWith("-FBS"))!, hb = cat.tests.find((t) => t.code.endsWith("-HB"))!;
  const req = await orderLabTests(D, vis.encounterId, { labFacilityId: L.facilityId, catalogTestIds: [fbs.id, hb.id] });
  report("LC2: the requisition is REQUESTED with its event", req.status === "REQUESTED" && (await eventsOf(req.id, "LabRequisitionChanged")).length === 1);
  await printRequisition(D, req.id);
  const slip = await prisma.clinicalDocument.findFirstOrThrow({ where: { encounterId: vis.encounterId, type: { not: "PRESCRIPTION" } }, orderBy: { createdAt: "desc" }, select: { storageRef: true } });
  const slipText = (await pdfText(new Uint8Array((await getStorageAdapter().get(slip.storageRef!)).bytes))).replace(/\s+/g, " ");
  report("LC2: the printed requisition labels the registration once", /Reg\. No\./.test(slipText) && !/Reg\. No\.\s*Reg\. No\./.test(slipText));
  report("LC2: a test the lab doesn't offer is refused", await refused(orderLabTests(D, vis.encounterId, { labFacilityId: L2.facilityId, catalogTestIds: [fbs.id] })));
  const inbox = await labInbox(T);
  const inboxText = JSON.stringify(inbox);
  report("LC2: the lab's inbox shows the patient's name and tests", inbox.requisitions.some((r) => r.id === req.id && r.tests.length === 2));
  report("LC2: …and never their history (no complaint, no prescription)", !inboxText.includes(DIAGNOSIS) && !inboxText.includes("Metformin"));
  report("LC2: another lab can't see or accept it", !JSON.stringify(await labInbox(P2)).includes(req.id) && await notFound(acceptRequisition(P2, req.id)));
  const other = await clinicWithDoctor(v, `Other Clinic ${tag}`);
  report("LC2: another clinic can't read the visit's orders", await notFound(visitRequisitions(await clinicCtx(other.userId, other.facilityId), vis.encounterId)));

  // LC3 — accept.
  const acc = await acceptRequisition(T, req.id);
  const accRow = await prisma.labAccession.findUniqueOrThrow({ where: { id: acc.accessionId } });
  const labPatient = await prisma.patient.findUniqueOrThrow({ where: { id: accRow.patientId } });
  const link = await prisma.personPatientLink.findFirst({ where: { patientId: labPatient.id, status: "ACTIVE" } });
  report("LC3: the lab's own record, at the lab, linked to the same Person", labPatient.facilityId === L.facilityId && link?.personId === A.personId && link?.method === "LAB_ORDER");
  const orders = await prisma.labOrder.findMany({ where: { encounterId: accRow.encounterId } });
  report("LC3: one LabOrder (LabOrderPlaced) and one specimen per test", orders.length === 2 && (await Promise.all(orders.map((o) => eventsOf(o.id, "LabOrderPlaced")))).every((e) => e.length === 1) && (await prisma.specimen.count({ where: { encounterId: accRow.encounterId } })) === 2);
  report("LC3: accepting twice is refused", await refused(acceptRequisition(T, req.id)));
  report("LC3: declining an accepted requisition is refused", await refused(declineRequisition(T, req.id, { reason: "OTHER" })));

  // LC4 — the bench and release.
  await bench(T, acc.accessionId, { [fbs.name]: "450", [hb.name]: "13.5" });
  const entered = await accessionView(T, acc.accessionId);
  const fbsRes = entered.tests.find((t) => t.name === fbs.name)!.result!;
  const hbRes = entered.tests.find((t) => t.name === hb.name)!.result!;
  report("LC4: flags come from the lab's range (FBS 450 critical high; Hb 13.5 within range: NORMAL)", fbsRes.isCritical && fbsRes.abnormalFlag === "CRITICAL_HIGH" && hbRes.abnormalFlag === "NORMAL" && !hbRes.isCritical);
  report("LC4: nothing reaches the doctor before release", (await visitRequisitions(D, vis.encounterId)).requisitions[0].results.length === 0);
  const rel = await releaseAccession(P, acc.accessionId);
  report("LC4: release: RELEASED and critical, with a signed report", rel.status === "RELEASED" && rel.critical && !!rel.documentId);
  report("LC4: LabReportReleased and LabCriticalValueRaised", (await eventsOf(acc.accessionId, "LabReportReleased")).length === 1 && (await eventsOf(acc.accessionId, "LabCriticalValueRaised")).length === 1);
  report("LC4: every result VERIFIED (LabResultReleased each)", (await prisma.labResult.count({ where: { labOrder: { encounterId: accRow.encounterId }, status: "VERIFIED", isCurrent: true } })) === 2);
  report("LC4: the requisition is REPORTED", (await prisma.labRequisition.findUniqueOrThrow({ where: { id: req.id } })).status === "REPORTED");
  const notice = await prisma.personNotification.findFirst({ where: { personId: A.personId, kind: "LAB_REPORT_READY" } });
  report("LC4: the person is told, with no value or test name", !!notice && !`${notice.title} ${notice.body}`.includes("450") && !`${notice.title} ${notice.body}`.includes(fbs.name));
  report("LC4: releasing twice is refused", await refused(releaseAccession(P, acc.accessionId)));
  await drain();
  const alert = await prisma.notification.findFirst({ where: { recipientStaffId: c.staffId, sourceType: "LAB_ACCESSION", sourceId: acc.accessionId } });
  report("LC4: the ordering doctor gets a CRITICAL alert at their clinic", alert?.priority === "CRITICAL" && alert.facilityId === c.facilityId);
  report("LC4: …with no value in it", !!alert && !`${alert.title} ${alert.body}`.includes("450"));
  await drain();
  report("LC4: the alert isn't duplicated on a second dispatch", (await prisma.notification.count({ where: { sourceType: "LAB_ACCESSION", sourceId: acc.accessionId } })) === 1);
  const call = await recordCriticalCall(T, acc.accessionId, { party: "DOCTOR", outcome: "REACHED" });
  report("LC4: the critical call is recorded (LabCriticalCallRecorded), with the minutes since release", call.minutesAfterRelease !== null && (await eventsOf(acc.accessionId, "LabCriticalCallRecorded")).length === 1, `${call.minutesAfterRelease} min`);
  const dash = await labDashboard(P);
  report("LC4: the dashboard counts the doctor's order and the call on time", dash.orders.doctor >= 1 && dash.critical.calledOnTime >= 1 && dash.byClinic.some((b) => b.clinic.includes("Lab Clinic")));

  // LC5 — the ordering doctor reads the results, logged.
  const logsBefore = await prisma.recordAccessLog.count({ where: { actorUserId: c.userId, patientId: A.patientId } });
  const personLogBefore = await prisma.personAccessLogEntry.count({ where: { personId: A.personId, actorUserId: c.userId } });
  const seen = await visitRequisitions(D, vis.encounterId);
  report("LC5: the ordering doctor sees the verified results of their requisition", seen.requisitions[0].status === "REPORTED" && seen.requisitions[0].results.some((r) => r.value === "450" && r.critical));
  report("LC5: the read is in the record-access log and the person's access log", (await prisma.recordAccessLog.count({ where: { actorUserId: c.userId, patientId: A.patientId } })) === logsBefore + 1 && (await prisma.personAccessLogEntry.count({ where: { personId: A.personId, actorUserId: c.userId } })) === personLogBefore + 1);

  // LC6 — a proxy books for a parent, with home collection.
  const parent = await sharer(), childP = await sharer();
  await prisma.proxyGrant.create({ data: { memberPersonId: parent.personId, proxyPersonId: childP.personId, basis: "MEMBER_CHOICE", status: "ACTIVE", grantedByPersonId: parent.personId, permissions: ["VIEW"], categories: ["LABS"] } });
  const slot = tomorrowNine(appNow());
  const ADDRESS = `House ${tag}, Safdarjung Enclave, New Delhi`;
  report("LC6: a proxy without BOOK can't book", await refused(bookLabTest(childP.userId, { labFacilityId: L.facilityId, catalogTestIds: [hb.id], memberPersonId: parent.personId, slotStart: slot })));
  await prisma.proxyGrant.updateMany({ where: { memberPersonId: parent.personId, proxyPersonId: childP.personId }, data: { permissions: ["VIEW", "BOOK"] } });
  const bk = await bookLabTest(childP.userId, { labFacilityId: L.facilityId, catalogTestIds: [hb.id, fbs.id], memberPersonId: parent.personId, slotStart: slot, homeCollection: true, pincode: "110016", address: ADDRESS });
  const bkRow = await prisma.labBooking.findUniqueOrThrow({ where: { id: bk.id } });
  report("LC6: booked for the parent, by the proxy, with the total at the lab's prices", bkRow.personId === parent.personId && bkRow.bookedByPersonId === childP.personId && bk.totalMinor === (hb.priceMinor ?? 0) + (fbs.priceMinor ?? 0));
  report("LC6: the booking is in the parent's access log", (await prisma.personAccessLogEntry.count({ where: { personId: parent.personId, kind: "PROXY_ACTION" } })) >= 1);
  report("LC6: LabBookingChanged REQUESTED", (await eventsOf(bk.id, "LabBookingChanged")).length === 1);
  report("LC6: the address isn't stored in plain text", !!bkRow.addressCipher && !bkRow.addressCipher.includes("Safdarjung") && !JSON.stringify(bkRow).includes("Safdarjung"));
  const otherBk = await bookLabTest(parent.userId, { labFacilityId: L.facilityId, catalogTestIds: [hb.id], slotStart: slot });
  report("LC6: the sealed address can't be opened on another row", await refused(Promise.resolve().then(() => openAddress(otherBk.id, bkRow.addressCipher!, bkRow.addressKeyVersion!))));
  report("LC6: a pincode the lab doesn't serve is refused", await refused(bookLabTest(parent.userId, { labFacilityId: L.facilityId, catalogTestIds: [hb.id], slotStart: slot, homeCollection: true, pincode: "400001", address: ADDRESS })));
  const savedKey = process.env.LAB_ADDRESS_KEY_1;
  delete process.env.LAB_ADDRESS_KEY_1;
  report("LC6: without the address key, home collection is refused", await refused(bookLabTest(parent.userId, { labFacilityId: L.facilityId, catalogTestIds: [hb.id], slotStart: slot, homeCollection: true, pincode: "110016", address: ADDRESS })));
  process.env.LAB_ADDRESS_KEY_1 = savedKey;
  const phleb = await labStaff(L.facilityId);
  const PH = await labCtx(phleb.userId, L.facilityId);
  const bacc = await acceptBooking(T, bk.id, { assignedUserId: phleb.userId });
  report("LC6: the lab accepts; the booking's person is linked to the lab's record", (await prisma.personPatientLink.count({ where: { personId: parent.personId, facilityId: L.facilityId, status: "ACTIVE" } })) === 1);
  // The slot is tomorrow: the phlebotomist's list is for the slot's day.
  await prisma.labBooking.update({ where: { id: bk.id }, data: { slotStart: appNow() } });
  const visits = await myCollectionsToday(PH);
  report("LC6: the assigned phlebotomist sees the address on the day", visits.visits.some((x) => x.bookingId === bk.id && x.address === ADDRESS));
  report("LC6: another technician doesn't", !JSON.stringify(await myCollectionsToday(T)).includes("Safdarjung"));
  report("LC6: the lab's patient record doesn't carry the address", !JSON.stringify(await prisma.patient.findUniqueOrThrow({ where: { id: (await prisma.labAccession.findUniqueOrThrow({ where: { id: bacc.accessionId } })).patientId } })).includes("Safdarjung"));
  report("LC6: only the assigned phlebotomist (or the admin) marks it collected", await notFound(markCollected(T, bacc.accessionId)));
  await markCollected(PH, bacc.accessionId);
  const collected = await prisma.labBooking.findUniqueOrThrow({ where: { id: bk.id } });
  report("LC6: collected: COLLECTED, address purge set for 30 days later, HomeCollectionChanged", collected.status === "COLLECTED" && !!collected.addressPurgeAfter && (await eventsOf(bk.id, "HomeCollectionChanged")).length === 1);
  await purgeCollectionAddresses({ now: new Date(appNow().getTime() + 31 * 86_400_000) });
  report("LC6: 30 days on, the address is deleted (ADDRESS_PURGED)", (await prisma.labBooking.findUniqueOrThrow({ where: { id: bk.id } })).addressCipher === null && (await eventsOf(bk.id, "HomeCollectionChanged")).length === 2);

  // LC7 — the self-requested critical result.
  await receiveSamples(T, bacc.accessionId);
  const bview = await accessionView(T, bacc.accessionId);
  await enterLabResults(T, bacc.accessionId, { values: bview.tests.map((t) => ({ orderId: t.orderId, value: t.name === fbs.name ? "480" : "12.9" })) });
  await releaseAccession(P, bacc.accessionId);
  const crit = await prisma.personNotification.findFirst({ where: { personId: parent.personId, kind: "LAB_CRITICAL" } });
  report("LC7: the parent is told to see a doctor today, with no value", !!crit && !`${crit.title} ${crit.body}`.includes("480"));
  report("LC7: the booking is REPORTED and the report is ready", (await prisma.labBooking.findUniqueOrThrow({ where: { id: bk.id } })).status === "REPORTED" && !!(await prisma.personNotification.findFirst({ where: { personId: parent.personId, kind: "LAB_REPORT_READY" } })));
  // The report opens from the booking: the parent, or their proxy (VIEW + LABS, logged); never someone else.
  const proxyReads = await prisma.personAccessLogEntry.count({ where: { personId: parent.personId, kind: "PROXY_ACTION", detail: { path: ["action"], equals: "DOWNLOAD_LAB_REPORT" } } });
  const own = await myLabReport(parent.userId, bk.id);
  const viaProxy = await myLabReport(childP.userId, bk.id, parent.personId);
  report("LC7: the report opens from the booking, for the parent and for their proxy (the proxy's read logged)", own.downloadUrl.length > 0 && viaProxy.downloadUrl.length > 0
    && (await prisma.personAccessLogEntry.count({ where: { personId: parent.personId, kind: "PROXY_ACTION", detail: { path: ["action"], equals: "DOWNLOAD_LAB_REPORT" } } })) === proxyReads + 1);
  const outsider = await sharer();
  report("LC7: someone else can't open it; nor before it's reported", (await notFound(myLabReport(outsider.userId, bk.id))) && (await notFound(myLabReport(outsider.userId, bk.id, parent.personId))) && (await notFound(myLabReport(parent.userId, otherBk.id))));
  report("LC7: the bookings list says the report is ready", (await myLabBookings(parent.userId)).bookings.some((b) => b.id === bk.id && b.reportReady));

  // LC9 — the doctor's order, collected at home: the patient books a slot for the requisition; accepting the booking
  // accepts the requisition (one accession, source REQUISITION, both linked).
  const tok9 = await registerWalkIn(D, { patientId: A.patientId });
  const vis9 = await startVisit(D, { tokenId: tok9.tokenId });
  const req9 = await orderLabTests(D, vis9.encounterId, { labFacilityId: L.facilityId, catalogTestIds: [hb.id] });
  const stranger = await sharer();
  report("LC9: someone else can't book against the patient's requisition", await notFound(bookLabTest(stranger.userId, { labFacilityId: L.facilityId, requisitionId: req9.id, slotStart: slot })));
  const mineBefore = await myLabBookings(A.userId);
  report("LC9: the patient sees the doctor's order to book", mineBefore.orders.some((o) => o.requisitionId === req9.id && o.tests.length === 1));
  const bk9 = await bookLabTest(A.userId, { labFacilityId: L.facilityId, requisitionId: req9.id, slotStart: slot, homeCollection: true, pincode: "110017", address: ADDRESS });
  report("LC9: a second booking for the same order is refused", await refused(bookLabTest(A.userId, { labFacilityId: L.facilityId, requisitionId: req9.id, slotStart: slot })));
  const inbox9 = await labInbox(T);
  report("LC9: the lab sees it once, as a booking with the ordering doctor", !inbox9.requisitions.some((r) => r.id === req9.id) && inbox9.bookings.some((b) => b.id === bk9.id && !!b.orderedBy));
  report("LC9: the requisition can't be accepted around the booking", await refused(acceptRequisition(T, req9.id)));
  const acc9 = await acceptBooking(T, bk9.id, { assignedUserId: phleb.userId });
  const acc9Row = await prisma.labAccession.findUniqueOrThrow({ where: { id: acc9.accessionId } });
  report("LC9: accepting the booking accepts the requisition (one accession, both linked)", acc9Row.source === "REQUISITION" && acc9Row.requisitionId === req9.id && acc9Row.bookingId === bk9.id && (await prisma.labRequisition.findUniqueOrThrow({ where: { id: req9.id } })).status === "ACCEPTED");

  // LC8 — AI never writes.
  const labResults = await prisma.labResult.findMany({ where: { labOrder: { encounter: { facilityId: L.facilityId } } }, select: { status: true, verifiedByStaffId: true } });
  report("LC8: every released result was verified by the lab's pathologist (a person), none by an AI path", labResults.length === 4 && labResults.every((r) => r.status === "VERIFIED" && r.verifiedByStaffId === P.staffId));

  await done();
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
