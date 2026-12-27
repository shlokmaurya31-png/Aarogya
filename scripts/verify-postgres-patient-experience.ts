/**
 * Patient experience (docs/PATIENT_EXPERIENCE_DESIGN.md) — the person-level services, against Postgres.
 *
 *   PX1  prescriptions: the person's own from a clinic visit, with the clinic and the PDF; a proxy needs VIEW and the
 *        PRESCRIPTIONS category (else 404, like an unknown person), and every proxy read is in the member's access log
 *   PX2  the home: "New for you" carries the prescription notice and clears when opened (one's own notices only)
 *   PX3  reminders: opt-in per medicine, times from the frequency, never twice, WhatsApp only when opted in; the sweep
 *        sends one per plan per dose time (twice-run safe), moves quiet hours to 07:00, stops at once when turned off;
 *        a proxy's reminder goes to the proxy; every change emits its event in the same transaction
 *   PX4  ABDM: test mode only; an Aadhaar-like number refused whole; request → consent → fetched by the consumer →
 *        person-owned, labelled records and a notice; another person sees and touches nothing; revoke keeps what came;
 *        delete; a share carries them only when ABDM is ticked; no ABHA address or name in any event
 *   PX5  the home's cards: the person's own records only; a lab value appears once it is verified, never before; vitals
 *        as recorded; an ended link's record is gone while the others stay
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerWalkIn } from "../src/lib/clinic/queue";
import { startVisit } from "../src/lib/clinic/visit";
import { signPrescription } from "../src/lib/clinic/prescriptions";
import { personHome, markNoticeSeen, personPrescriptions, prescriptionPdf } from "../src/lib/patient/personHome";
import { unlinkByPerson } from "../src/lib/person/linking";
import { personSnapshot } from "../src/lib/patient/personSnapshot";
import { createReminder, changeReminder, stopReminder, markDose, myReminders, sweepReminders, outOfQuietHours, TZ } from "../src/lib/reminders/reminders";
import { startPull, decidePull, revokePull, myPulls, myExternalRecords, deleteExternalRecord } from "../src/lib/abdmHiu/pulls";
import { hiuAdapter } from "../src/lib/abdmHiu/adapter";
import { listMedications, listPrescriptions } from "../src/lib/patient/experience/medications";
import { buildPatientTimeline } from "../src/lib/patient/timeline";
import { shareHistory } from "../src/lib/sharing/history";
import type { ShareScope } from "../src/lib/sharing/resolve";
import { appNow } from "../src/lib/time/clock";
import { addDays, dayKey, zonedInstant } from "../src/lib/time/zone";
import { drain, notFound, refused, reporter, sharer, tag } from "./lib/shareFixture";
import { clinicCtx, clinicStaff, clinicWithDoctor, linkedPatient, platformVerifier } from "./lib/clinicFixture";

const { report, done } = reporter();
const AMLO = { inn: "Amlodipine", strength: "5 mg", form: "TAB", dose: "1", frequency: "OD" as const, days: 30, timing: "ANY" as const };
const MET = { inn: "Metformin", strength: "500 mg", form: "TAB", dose: "1", frequency: "BD" as const, days: 30, timing: "AFTER_FOOD" as const };
const PCM = { inn: "Paracetamol", strength: "500 mg", form: "TAB", dose: "1", frequency: "TDS" as const, days: 5, timing: "AFTER_FOOD" as const };

async function grant(memberPersonId: string, proxyPersonId: string, categories: string[]) {
  await prisma.proxyGrant.updateMany({ where: { memberPersonId, proxyPersonId, status: "ACTIVE" }, data: { status: "REVOKED" } });
  return prisma.proxyGrant.create({ data: { memberPersonId, proxyPersonId, basis: "MEMBER_CHOICE", status: "ACTIVE", grantedByPersonId: memberPersonId, permissions: ["VIEW"], categories: categories as never } });
}
const at = (minute: number) => zonedInstant(dayKey(appNow(), TZ), minute, TZ);
const eventCount = (aggregateId: string, type: string) => prisma.domainEventOutbox.count({ where: { aggregateId, eventType: type } });

async function main() {
  // A clinic visit with a signed prescription, for a person with an account.
  const v = await platformVerifier();
  const c = await clinicWithDoctor(v, `PX Clinic ${tag}`);
  const doc = await clinicCtx(c.userId, c.facilityId);
  const desk = await clinicCtx((await clinicStaff(c.facilityId)).userId, c.facilityId);
  const A = await linkedPatient(c.facilityId);
  const tok = await registerWalkIn(desk, { patientId: A.patientId });
  const vis = await startVisit(doc, { tokenId: tok.tokenId });
  await signPrescription(doc, vis.encounterId, { lines: [AMLO, MET, PCM] });
  await drain();
  const orders = await prisma.medicationOrder.findMany({ where: { encounterId: vis.encounterId }, select: { id: true, genericName: true, drugName: true } });
  const order = (n: string) => orders.find((o) => (o.genericName ?? o.drugName).startsWith(n))!.id;
  const Q = await sharer(); // a family member who may become A's proxy
  const X = await sharer(); // a stranger

  // PX1 — prescriptions.
  const own = await personPrescriptions(A.userId);
  const rx = own.prescriptions.find((p) => p.visitId === vis.encounterId);
  report("PX1a: the person sees their clinic prescription, every line, with the clinic and its PDF", !!rx && rx.lines.length === 3 && rx.facilityKind === "CLINIC" && !!rx.documentId);
  const lineOf = (name: string) => (rx!.lines as { name: string; strength: string | null }[]).find((l) => l.name === name);
  report("PX1a2: each line keeps its strength (5 mg; 500 mg)", lineOf("Amlodipine")?.strength === "5 mg" && lineOf("Metformin")?.strength === "500 mg");
  const pscope = { patientIds: [A.patientId], allowedClasses: new Set(["PRESCRIPTIONS", "MEDICATIONS"]) } as unknown as Parameters<typeof listPrescriptions>[0];
  report("PX1a3: …and so do the patient portal's prescription and medicine lists, and the timeline",
    (await listPrescriptions(pscope)).some((p) => p.drug === "Amlodipine" && p.dose === "5 mg, 1") && (await listMedications(pscope)).some((m) => m.drug === "Metformin" && m.dose === "500 mg, 1")
    && (await buildPatientTimeline(A.patientId, { kind: "PATIENT" })).some((t) => t.summary.includes("Amlodipine 5 mg, 1")));
  report("PX1b: the PDF is a short-lived link for its owner", !!(await prescriptionPdf(A.userId, rx!.documentId!)).downloadUrl);
  report("PX1c: a stranger can't open it (404, like an unknown document)", (await notFound(prescriptionPdf(X.userId, rx!.documentId!))) && (await notFound(prescriptionPdf(X.userId, `c${tag}unknown`))));
  report("PX1d: no grant: a member's prescriptions are 404", await notFound(personPrescriptions(Q.userId, A.personId)));
  await grant(A.personId, Q.personId, ["LABS"]);
  report("PX1e: a grant without PRESCRIPTIONS: still 404", await notFound(personPrescriptions(Q.userId, A.personId)));
  await grant(A.personId, Q.personId, ["PRESCRIPTIONS"]);
  const logBefore = await prisma.personAccessLogEntry.count({ where: { personId: A.personId, kind: "PROXY_ACTION" } });
  const viaProxy = await personPrescriptions(Q.userId, A.personId);
  const logged = await prisma.personAccessLogEntry.findFirst({ where: { personId: A.personId, kind: "PROXY_ACTION" }, orderBy: { createdAt: "desc" } });
  report("PX1f: with VIEW and PRESCRIPTIONS the proxy sees them, and the read is in the member's access log",
    viaProxy.prescriptions.some((p) => p.visitId === vis.encounterId) && (await prisma.personAccessLogEntry.count({ where: { personId: A.personId, kind: "PROXY_ACTION" } })) === logBefore + 1 && JSON.stringify(logged?.detail ?? {}).includes("VIEW_PRESCRIPTIONS"));

  // PX2 — the home.
  const home = await personHome(A.userId);
  const card = home.newForYou.find((n) => n.kind === "PRESCRIPTION_READY");
  report("PX2a: New for you carries the prescription notice, linked to the prescriptions", !!card && card.href === "/patient/prescriptions");
  report("PX2b: someone else can't clear it", await notFound(markNoticeSeen(X.userId, card!.id)));
  await markNoticeSeen(A.userId, card!.id);
  await markNoticeSeen(A.userId, card!.id); // twice is fine
  report("PX2c: opened, it clears", !(await personHome(A.userId)).newForYou.some((n) => n.id === card!.id));
  report("PX2d: the proxy's home lists the member it may see", (await personHome(Q.userId)).members.some((m) => m.personId === A.personId));

  // PX3 — reminders.
  const r1 = await createReminder(A.userId, { medicationOrderId: order("Amlodipine") });
  const r2 = await createReminder(A.userId, { medicationOrderId: order("Paracetamol") });
  report("PX3a: times come from the frequency (OD 09:00; TDS 09:00, 14:00, 21:00), in the app by default", r1.times.join() === "09:00" && r2.times.join() === "09:00,14:00,21:00" && r1.channel === "APP");
  report("PX3a2: a reminder names the medicine with its strength", (await myReminders(A.userId)).reminders.find((r) => r.id === r1.id)?.medicine?.dose === "5 mg, 1");
  report("PX3b: turning on emits ReminderPlanChanged in the same transaction", (await eventCount(r1.id, "ReminderPlanChanged")) === 1);
  report("PX3c: the same medicine twice is refused", await refused(createReminder(A.userId, { medicationOrderId: order("Amlodipine") })));
  report("PX3d: WhatsApp without the person's opt-in is refused", await refused(createReminder(A.userId, { medicationOrderId: order("Metformin"), channel: "WHATSAPP" })));
  report("PX3e: a stranger can't set a reminder on someone else's medicine", await notFound(createReminder(X.userId, { medicationOrderId: order("Metformin") })));
  report("PX3f: an unknown field is refused (strict)", await refused(createReminder(A.userId, { medicationOrderId: order("Metformin"), extra: 1 })));

  await sweepReminders({ now: at(9 * 60 + 5) });
  await sweepReminders({ now: at(9 * 60 + 6) });
  const d1 = await prisma.reminderDose.findMany({ where: { planId: r1.id } });
  report("PX3g: one dose per plan per time, even when the sweep runs twice", d1.length === 1 && d1[0].status === "SENT");
  const notes = await prisma.personNotification.count({ where: { personId: A.personId, kind: "REMINDER_DUE", dedupeKey: { startsWith: "REMINDER_DUE:" } } });
  report("PX3h: the dose is a REMINDER_DUE notice in the app and a ReminderDue event", notes >= 2 && (await eventCount(r1.id, "ReminderDue")) === 1);
  await sweepReminders({ now: at(12 * 60) });
  report("PX3i: no dose before its time", (await prisma.reminderDose.count({ where: { planId: r2.id } })) === 1);
  report("PX3j: an old dose time is never sent late (more than 2 hours)", (await sweepReminders({ now: at(17 * 60) })) && (await prisma.reminderDose.count({ where: { planId: r2.id, dueAt: at(14 * 60) } })) === 0);

  await markDose(A.userId, d1[0].id, { to: "TAKEN" });
  report("PX3k: marked taken, with ReminderDoseMarked; twice is refused", (await prisma.reminderDose.findUniqueOrThrow({ where: { id: d1[0].id } })).status === "TAKEN" && (await eventCount(r1.id, "ReminderDoseMarked")) === 1 && (await refused(markDose(A.userId, d1[0].id, { to: "SKIPPED" }))));
  report("PX3l: someone else can't mark, change or stop it", (await notFound(markDose(X.userId, d1[0].id, { to: "TAKEN" }))) && (await notFound(stopReminder(X.userId, r1.id))) && (await notFound(changeReminder(X.userId, r1.id, { times: ["10:00"], version: 1 }))));

  // Quiet hours: 23:30 moves to 07:00.
  report("PX3m: quiet hours (22:00–07:00) move to 07:00", outOfQuietHours(23 * 60 + 30) === 7 * 60 && outOfQuietHours(5 * 60) === 7 * 60 && outOfQuietHours(21 * 60 + 59) === 21 * 60 + 59);
  const r3 = await createReminder(A.userId, { medicationOrderId: order("Metformin"), times: ["23:30"] });
  await sweepReminders({ now: at(7 * 60 + 2) });
  const d3 = await prisma.reminderDose.findMany({ where: { planId: r3.id } });
  report("PX3n: a 23:30 reminder is sent at 07:00, never at night", d3.length === 1 && d3[0].dueAt.getTime() === at(7 * 60).getTime());
  await changeReminder(A.userId, r3.id, { times: ["13:00"], version: 1 });
  report("PX3o: a stale version is refused", await refused(changeReminder(A.userId, r3.id, { times: ["13:00"], version: 1 })));

  await stopReminder(A.userId, r2.id);
  await sweepReminders({ now: at(14 * 60 + 1) });
  report("PX3p: turned off, it stops at once (no 14:00 dose)", (await prisma.reminderDose.count({ where: { planId: r2.id, dueAt: at(14 * 60) } })) === 0 && (await prisma.reminderPlan.findUniqueOrThrow({ where: { id: r2.id } })).status === "STOPPED");

  const rq = await createReminder(Q.userId, { medicationOrderId: order("Paracetamol"), memberPersonId: A.personId });
  const qPlan = await prisma.reminderPlan.findUniqueOrThrow({ where: { id: rq.id } });
  await sweepReminders({ now: at(9 * 60 + 10) });
  const qDose = await prisma.reminderDose.findFirst({ where: { planId: rq.id } });
  const qNote = await prisma.personNotification.findFirst({ where: { dedupeKey: `REMINDER_DUE:${qDose?.id}` } });
  report("PX3q: a proxy's reminder is about the member and goes to the proxy", qPlan.personId === A.personId && qPlan.recipientPersonId === Q.personId && qNote?.personId === Q.personId);
  report("PX3r: the member's reminders list doesn't show the proxy's, the proxy's shows it for the member",
    !(await myReminders(A.userId)).reminders.some((r) => r.id === rq.id) && (await myReminders(Q.userId)).reminders.some((r) => r.id === rq.id && !r.forSelf));
  await grant(A.personId, Q.personId, ["LABS"]);
  report("PX3s: without PRESCRIPTIONS the proxy can't add one", await notFound(createReminder(Q.userId, { medicationOrderId: order("Metformin"), memberPersonId: A.personId })));

  // PX4 — ABDM.
  const before = process.env.ABDM_HIU_MODE;
  process.env.ABDM_HIU_MODE = "live";
  report("PX4a: only test mode: any other ABDM_HIU_MODE is refused", await refused(Promise.resolve().then(() => hiuAdapter())));
  process.env.ABDM_HIU_MODE = before ?? "";
  if (before === undefined) delete process.env.ABDM_HIU_MODE;
  const hip = hiuAdapter().hips()[0].hipId;
  const body = { abhaAddress: `px${tag}@sbx`, hipId: hip, hiTypes: ["PRESCRIPTION", "DIAGNOSTIC_REPORT"], from: "2025-01-01", to: dayKey(appNow(), TZ) };
  report("PX4b: an Aadhaar-like number anywhere is refused whole", (await refused(startPull(A.userId, { ...body, abhaAddress: "2345 6789 0123" }))) && (await refused(startPull(A.userId, { ...body, note: "234567890123" }))));
  report("PX4c: an unknown hospital is 404; an unknown field is refused", (await notFound(startPull(A.userId, { ...body, hipId: "NOPE-HIP" }))) && (await refused(startPull(A.userId, { ...body, x: 1 }))));
  report("PX4c2: a period that ends tomorrow is refused; today is fine at any hour (PX4d)", await refused(startPull(A.userId, { ...body, to: addDays(dayKey(appNow(), TZ), 1) })));
  const pull = await startPull(A.userId, body);
  report("PX4d: the request waits for the person's consent, with AbdmPullRequested", pull.status === "REQUESTED" && (await eventCount(pull.id, "AbdmPullRequested")) === 1);
  report("PX4e: someone else can't approve, revoke or see it", (await notFound(decidePull(X.userId, pull.id, { decision: "APPROVE" }))) && (await notFound(revokePull(X.userId, pull.id))) && !(await myPulls(X.userId)).pulls.some((p) => p.id === pull.id));
  await decidePull(A.userId, pull.id, { decision: "APPROVE" });
  report("PX4f: approved twice is refused", await refused(decidePull(A.userId, pull.id, { decision: "APPROVE" })));
  await drain();
  const p2 = await prisma.abdmPull.findUniqueOrThrow({ where: { id: pull.id } });
  const recs = await myExternalRecords(A.userId);
  const mine = recs.records.filter((r) => r.hipName === p2.hipName);
  report("PX4g: the consumer fetched them: FETCHED, one record per type, labelled with the hospital", p2.status === "FETCHED" && mine.length >= 2 && mine.every((r) => r.source === "ABDM"));
  report("PX4h: ExternalRecordsReceived and the ABDM_RECORDS_ARRIVED notice", (await eventCount(pull.id, "ExternalRecordsReceived")) === 1 && !!(await prisma.personNotification.findUnique({ where: { dedupeKey: `ABDM_RECORDS_ARRIVED:${pull.id}` } })));
  report("PX4i: a stranger sees none and can't delete one", !(await myExternalRecords(X.userId)).records.length && (await notFound(deleteExternalRecord(X.userId, mine[0].id))));
  const evs = await prisma.domainEventOutbox.findMany({ where: { aggregateId: pull.id } });
  report("PX4j: no ABHA address, name or record text in any of its events", evs.length >= 3 && !evs.some((e) => JSON.stringify(e.payload).match(new RegExp([`px${tag}`, "Metformin", "HbA1c", A.phone].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i"))));

  const scope = (categories: string[]): ShareScope => ({ ref: "px", shareId: null, sessionId: null, via: "SHARE_CODE", legacy: false, personId: A.personId, subjectPatientId: A.patientId, patientIds: [A.patientId], facilityIds: [c.facilityId], categories: categories as never, sensitive: [], recordedFrom: null, recordedTo: null, expiresAt: null } as ShareScope);
  const without = await shareHistory(scope(["PRESCRIPTIONS", "LABS", "UPLOADS"]));
  const withAbdm = await shareHistory(scope(["PRESCRIPTIONS", "ABDM"]));
  report("PX4k: a share carries ABDM records only when ABDM is ticked", without?.abdm === undefined && (withAbdm?.abdm?.length ?? 0) >= 2);

  await revokePull(A.userId, pull.id);
  report("PX4l: revoked: no more fetches, what came stays the person's", (await prisma.abdmPull.findUniqueOrThrow({ where: { id: pull.id } })).status === "REVOKED" && (await myExternalRecords(A.userId)).records.length === recs.records.length);
  await deleteExternalRecord(A.userId, mine[0].id);
  report("PX4m: deleted: gone from the list, with ExternalRecordDeleted", !(await myExternalRecords(A.userId)).records.some((r) => r.id === mine[0].id) && (await eventCount(mine[0].id, "ExternalRecordDeleted")) === 1);
  const denied = await startPull(A.userId, body);
  await decidePull(A.userId, denied.id, { decision: "DENY" });
  await drain();
  report("PX4n: declined: nothing is fetched", (await prisma.abdmPull.findUniqueOrThrow({ where: { id: denied.id } })).status === "DENIED" && !(await prisma.externalRecord.count({ where: { pullId: denied.id } })));

  // PX5 — the home's cards.
  const staffId = (await prisma.encounter.findUniqueOrThrow({ where: { id: vis.encounterId }, select: { attendingStaffId: true } })).attendingStaffId!;
  await prisma.vital.create({ data: { encounterId: vis.encounterId, recordedByStaffId: staffId, sbp: 128, dbp: 82 } });
  const lab = (testName: string, status: "ENTERED" | "VERIFIED", value: string) => prisma.labOrder.create({ data: { encounterId: vis.encounterId, patientId: A.patientId, testName, category: "BIOCHEMISTRY", orderedByStaffId: staffId, results: { create: { value, unit: "mg/dL", status, isCurrent: true } } } });
  await lab(`Glucose ${tag}`, "VERIFIED", "112");
  await lab(`Creatinine ${tag}`, "ENTERED", "9.9");
  const ok = <T,>(x: { status: "OK"; data: T } | { status: "UNAVAILABLE" }): T => { if (x.status !== "OK") throw new Error("a section failed"); return x.data; };
  const snap = await personSnapshot(A.userId);
  report("PX5a: a verified value is a trend and in the timeline", ok(snap.trends).some((x) => x.name === `Glucose ${tag}` && x.latest === "112") && ok(snap.timeline).some((x) => x.kind === "LAB" && x.detail === `Glucose ${tag}`));
  report("PX5b: a value the lab hasn't verified is nowhere in the answer", !JSON.stringify(snap).includes(`Creatinine ${tag}`));
  report("PX5c: vitals as recorded, and the clinic visit with its prescription in the timeline", ok(snap.trends).some((x) => x.name === "bp" && x.latest === "128/82") && ok(snap.timeline).some((x) => x.id === `VISIT:${vis.encounterId}`) && ok(snap.timeline).some((x) => x.kind === "PRESCRIPTION" && !!x.detail?.includes("Amlodipine")));
  const other = await personSnapshot(X.userId);
  report("PX5d: another person's home carries none of it", !ok(other.trends).some((x) => x.name === `Glucose ${tag}`) && !ok(other.timeline).some((x) => x.id === `VISIT:${vis.encounterId}`));
  await unlinkByPerson(A.userId, (await prisma.personPatientLink.findFirstOrThrow({ where: { personId: A.personId, patientId: A.patientId, status: "ACTIVE" }, select: { id: true } })).id);
  const ended = await personSnapshot(A.userId);
  report("PX5e: once the link ends, that record's values and visits are gone; the person's other hospital stays",
    ok(snap.timeline).some((x) => x.id === `VISIT:${A.punEnc}`) && !ok(ended.trends).length && ok(ended.timeline).map((x) => x.id).join() === `VISIT:${A.punEnc}`);

  await done();
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
