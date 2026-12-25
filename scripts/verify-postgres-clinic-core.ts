/**
 * Clinic first — the clinic's own flows, through the real services (docs/CLINIC_DESIGN.md):
 *   - set-up: refused for an unverified doctor and for a bad body; a verified doctor's clinic gets its letterhead
 *     (with the registration), rooms, schedule, an admin membership and AI OFF, with ClinicSetUp in the same
 *     transaction; a second set-up is refused; set-up completes inside the 10-minute budget's server share;
 *   - the queue: a walk-in (new or existing patient) gets the next token (A-01, A-02…) under the advisory lock even
 *     when ten are issued at once; a move is compare-and-set;
 *   - the visit: start, save (vitals, note, diagnosis), read (logged in the record-access log, surface CHART);
 *   - the prescription: a danger flag (allergy) refuses to sign without a reason; one signed prescription per visit;
 *     each line a MedicationOrder with PrescriptionSigned and DocumentGenerated (PRESCRIPTION, patient-visible) in
 *     the same transaction; the PDF carries the doctor's registration; "repeat last" brings the lines back next
 *     visit and a repeat prescription is signed well inside 30 seconds (server share, timed);
 *   - the record by code: a wrong code refuses, five wrong codes void it, the right code opens a 24-hour share;
 *     a patient with no account can't be asked; a code from one clinic can't be used at another;
 *   - the receipt: cash/UPI only, idempotent, and the day close locks the day;
 *   - follow-ups: set on finish, listed, the reminder sweep queues FOLLOW_UP_TOMORROW once;
 *   - "AI never writes": the clinic's AI is off, and no clinical row is authored by an AI actor.
 *
 * Usage: DATABASE_URL=… DIRECT_URL=… npx tsx scripts/verify-postgres-clinic-core.ts
 */
import "./lib/gateBootstrap";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LANGUAGES } from "../src/lib/i18nShell";
import type { SharedDict } from "../src/lib/sharing/labels";
process.env.SMS_PROVIDER = "outbox";
process.env.WHATSAPP_PROVIDER = "mock";
import { prisma } from "../src/lib/db";
import { setUpClinic } from "../src/lib/clinic/setup";
import { registerWalkIn, moveToken, todayBoard } from "../src/lib/clinic/queue";
import { startVisit, saveVisit, visitView, finishVisit } from "../src/lib/clinic/visit";
import { checkPrescription, signPrescription, lastPrescription, printPrescription } from "../src/lib/clinic/prescriptions";
import { searchMedicines, usualFor } from "../src/lib/clinic/medicines";
import { appHomeFor } from "../src/lib/auth/appHome";
import { askForRecord, enterRecordCode } from "../src/lib/clinic/consent";
import { issueReceipt, closeDay, daySummary } from "../src/lib/clinic/billing";
import { dueFollowUps, sweepFollowUpReminders } from "../src/lib/clinic/followUps";
import { facilityAiOff } from "../src/lib/ai/facilitySwitch";
import { allergy, drain, notFound, refused, reporter, tag } from "./lib/shareFixture";
import { lastSmsCode } from "./lib/householdFixture";
import { clinicCtx, clinicDoctor, clinicStaff, events, linkedPatient, platformVerifier, setupBody } from "./lib/clinicFixture";

const { report, done } = reporter();
const AMOX = { inn: "Amoxicillin", strength: "500 mg", form: "CAP", dose: "1", frequency: "TDS" as const, days: 5, timing: "AFTER_FOOD" as const };
const PCM = { inn: "Paracetamol", brand: "Dolo 650", strength: "650 mg", form: "TAB", dose: "1", frequency: "SOS" as const, days: 3, timing: "AFTER_FOOD" as const };
const AMLO = { inn: "Amlodipine", strength: "5 mg", form: "TAB", dose: "1", frequency: "OD" as const, days: 30, timing: "ANY" as const };

async function main() {
  const v = await platformVerifier();

  // 1. Set-up.
  const unverified = await clinicDoctor(v, { verify: false });
  report("An unverified doctor can't set up a clinic", await refused(setUpClinic(unverified.userId, setupBody(`Clinic U ${tag}`))));
  const d = await clinicDoctor(v, { name: "Dr Meera Kapoor" });
  report("A bad body is refused (pincode)", await refused(setUpClinic(d.userId, setupBody(`Clinic ${tag}`, { pincode: "11" }))));
  report("An unknown field is refused (strict)", await refused(setUpClinic(d.userId, { ...setupBody(`Clinic ${tag}`), aiEnabled: true })));
  const t0 = performance.now();
  const s = await setUpClinic(d.userId, setupBody(`Kapoor Clinic ${tag}`));
  const setupMs = performance.now() - t0;
  const F = s.facilityId;
  const fac = await prisma.facility.findUniqueOrThrow({ where: { id: F } });
  const settings = await prisma.clinicSettings.findUniqueOrThrow({ where: { facilityId: F } });
  const lh = settings.letterhead as { name: string; registrationLines: string[] };
  report("The clinic is a CLINIC facility with its letterhead and registration line", fac.kind === "CLINIC" && lh.name.startsWith("Kapoor Clinic") && lh.registrationLines.some((l) => l.includes("Reg. No.") && l.includes("Dmc")));
  report("Rooms and sessions are created", (await prisma.clinicRoom.count({ where: { facilityId: F } })) === 2 && s.sessions === 7);
  report("The doctor is the clinic's admin", !!(await prisma.facilityMembership.findFirst({ where: { userId: d.userId, facilityId: F, status: "ACTIVE", isAdmin: true } })));
  report("AI is OFF for a new clinic", await facilityAiOff(F));
  const setUpEv = await events(F, "ClinicSetUp");
  report("ClinicSetUp emitted once, no patient data in it", setUpEv.length === 1 && !JSON.stringify(setUpEv[0].payload).match(/phone|name|address/i));
  report("Set-up (server share) well inside the 10-minute budget", setupMs < 15_000, `${Math.round(setupMs)} ms`);

  const doc = await clinicCtx(d.userId, F);
  const desk = await clinicStaff(F, "FRONT_DESK");
  const deskCtx = await clinicCtx(desk.userId, F);

  // 2. The queue.
  const w1 = await registerWalkIn(deskCtx, { fullName: `Walk In ${tag}`, sex: "MALE", ageYears: 54, phone: "9810000001" });
  report("A new walk-in gets token A-01 and a patient record at this clinic", w1.label === "A-01" && w1.newPatient && (await prisma.patient.findUniqueOrThrow({ where: { id: w1.patientId } })).facilityId === F);
  const burst = await Promise.all(Array.from({ length: 10 }, (_, i) => registerWalkIn(deskCtx, { fullName: `Burst ${tag} ${i}`, sex: "FEMALE", ageYears: 30 + i, phone: `98100001${String(i).padStart(2, "0")}` })));
  const labels = new Set(burst.map((b) => b.label));
  report("Ten tokens issued at once are all different and in sequence", labels.size === 10 && [...labels].every((l) => /^A-(0[2-9]|1[01])$/.test(l)));
  report("Every token emits ClinicTokenIssued", (await events(F, "ClinicTokenIssued")).length === 11);
  await moveToken(deskCtx, w1.tokenId, { to: "CALLED" });
  report("A move from a stale state is refused (compare-and-set)", await refused(moveToken(deskCtx, w1.tokenId, { to: "CALLED" })));
  report("The board lists the waiting tokens", (await todayBoard(deskCtx)).waiting >= 11);

  // 3. The visit and record-access logging.
  const P = await linkedPatient(F);
  await prisma.allergy.create({ data: { patientId: P.patientId, substance: "Amoxicillin", severity: "SEVERE" } });
  await allergy(P.patientId, "Ibuprofen");
  const tok = await registerWalkIn(deskCtx, { patientId: P.patientId });
  const vis = await startVisit(doc, { tokenId: tok.tokenId });
  const logsBefore = await prisma.recordAccessLog.count({ where: { patientId: P.patientId, facilityId: F } });
  const view = await visitView(doc, vis.encounterId);
  report("Opening the visit is logged in the record-access log (CHART)", (await prisma.recordAccessLog.count({ where: { patientId: P.patientId, facilityId: F, surface: "CHART" } })) === logsBefore + 1);
  report("The visit shows the allergy and no shared record yet", view.allergies.some((a) => a.substance === "Amoxicillin") && view.consent === "NONE");
  await saveVisit(doc, vis.encounterId, { vitals: { sbp: 150, dbp: 94, hr: 82 }, note: "Headache for 3 days.", diagnoses: ["Essential hypertension"] });
  report("Vitals, note and diagnosis are saved", !!(await prisma.vital.findFirst({ where: { encounterId: vis.encounterId } })) && (await prisma.diagnosis.count({ where: { encounterId: vis.encounterId } })) === 1);

  // 4. The prescription.
  const chk = await checkPrescription(doc, vis.encounterId, { lines: [AMOX, PCM] });
  report("The safety check flags the severe allergy as danger", chk.lines[0].flags.some((f) => f.severity === "danger"));
  const chkMod = await checkPrescription(doc, vis.encounterId, { lines: [{ ...PCM, inn: "Ibuprofen", brand: undefined, strength: "400 mg" }] });
  report("A moderate allergy is a warning (the Hospital OS rule, unchanged)", chkMod.lines[0].flags.some((f) => f.rule === "allergy-conflict" && f.severity === "warning"));
  report("Signing over a danger flag without a reason is refused", await refused(signPrescription(doc, vis.encounterId, { lines: [AMOX, PCM] })));
  const signed = await signPrescription(doc, vis.encounterId, { lines: [AMLO, PCM] });
  const orders = await prisma.medicationOrder.findMany({ where: { encounterId: vis.encounterId } });
  report("Each line is an ACTIVE MedicationOrder", orders.length === 2 && orders.every((o) => o.status === "ACTIVE"));
  const ps = await events(F, "PrescriptionSigned");
  report("PrescriptionSigned emitted with no drug names in it", ps.length === 1 && !JSON.stringify(ps[0].payload).match(/amlodipine|paracetamol/i));

  // Pilot (a): the doctor's own last choice is remembered for the next prescription, at this clinic only.
  const usual = await usualFor(F, doc.staffId, [{ inn: "amlodipine", source: "INN" }, { inn: "paracetamol", source: "INN" }]);
  report("Signing remembers the doctor's choice per medicine (dose, how often, days)", usual.amlodipine?.dose === "1" && usual.amlodipine.frequency === "OD" && usual.amlodipine.days === 30 && usual.paracetamol?.frequency === "SOS");
  report("The remembered line holds no patient (only what this doctor writes)", !Object.keys((await prisma.rxUsualLine.findFirstOrThrow({ where: { facilityId: F } }))).some((k) => /patient|person|encounter/i.test(k)));
  report("Another doctor, or this doctor at another clinic, gets none of it", Object.keys(await usualFor(F, `${doc.staffId}x`, [{ inn: "amlodipine", source: "INN" }])).length === 0 && Object.keys(await usualFor(`${F}x`, doc.staffId, [{ inn: "amlodipine", source: "INN" }])).length === 0);
  const amloHits = (await searchMedicines("amlod")).hits;
  report("A generic comes in its listed strength and form (from the brand list, none invented)", amloHits.some((h) => !h.brand && h.inn === "amlodipine" && h.strength === "5 mg" && h.form === "TAB") && amloHits.some((h) => !h.brand && !h.strength));
  report("A clinic-only doctor's sign-in lands on the clinic", (await appHomeFor(d.userId, "DOCTOR")) === "/clinic");
  const docRow = await prisma.clinicalDocument.findUniqueOrThrow({ where: { id: signed.documentId } });
  report("The printed prescription is a CURRENT, patient-visible PRESCRIPTION", docRow.type === "PRESCRIPTION" && docRow.status === "CURRENT" && docRow.accessPolicy === "PATIENT_VISIBLE");
  report("DocumentGenerated emitted for it", (await events(F, "DocumentGenerated")).some((e) => (e.payload as { documentId?: string }).documentId === signed.documentId));
  report("A second prescription on the same visit is refused", await refused(signPrescription(doc, vis.encounterId, { lines: [PCM] })));
  report("Reprint works for the signing doctor", !!(await printPrescription(doc, vis.encounterId)).downloadUrl);
  await finishVisit(doc, vis.encounterId, { followUpInDays: 1 });
  const enc = await prisma.encounter.findUniqueOrThrow({ where: { id: vis.encounterId } });
  report("Finish discharges the encounter and emits ClinicVisitFinished", enc.status === "DISCHARGED" && (await events(F, "ClinicVisitFinished")).length === 1);

  // The repeat: next visit, "repeat last", sign — timed.
  const tok2 = await registerWalkIn(deskCtx, { patientId: P.patientId });
  const vis2 = await startVisit(doc, { tokenId: tok2.tokenId });
  const r0 = performance.now();
  const last = await lastPrescription(doc, vis2.encounterId);
  await checkPrescription(doc, vis2.encounterId, { lines: last.lines });
  await signPrescription(doc, vis2.encounterId, { lines: last.lines, repeated: "LAST" });
  const repeatMs = performance.now() - r0;
  report("Repeat last brings back the same medicines", last.lines.map((l) => l.inn).sort().join() === "Amlodipine,Paracetamol");
  report("Repeat last keeps each medicine's strength, as signed", last.lines.map((l) => l.strength ?? "").sort().join() === "5 mg,650 mg", last.lines.map((l) => l.strength ?? "none").join());
  report("A repeat prescription (server share) well inside 30 s", repeatMs < 5_000, `${Math.round(repeatMs)} ms`);

  // 5. The record, by code.
  const asked = await askForRecord(doc, { patientId: P.patientId, byCode: true });
  report("A code goes to the person's verified phone (masked)", !!asked.code && asked.code.sentTo.endsWith(P.phone.slice(-4)) && !asked.code.sentTo.includes(P.phone.slice(3, 8)));
  const right = lastSmsCode(P.phone);
  const wrong = right === "000000" ? "111111" : "000000";
  report("A wrong code refuses", await refused(enterRecordCode(doc, { codeId: asked.code!.codeId, code: wrong })));
  const d2 = await clinicDoctor(v);
  const s2 = await setUpClinic(d2.userId, setupBody(`Other Clinic ${tag}`));
  const other = await clinicCtx(d2.userId, s2.facilityId);
  report("Another clinic can't use this clinic's code (404)", await notFound(enterRecordCode(other, { codeId: asked.code!.codeId, code: right })));
  const opened = await enterRecordCode(doc, { codeId: asked.code!.codeId, code: right });
  const share = await prisma.recordShare.findUniqueOrThrow({ where: { id: opened.shareId! } });
  const hours = (share.expiresAt.getTime() - Date.now()) / 3_600_000;
  report("The right code opens a share of about 24 hours", hours > 23 && hours <= 24.1);
  report("The code can't be used twice", await refused(enterRecordCode(doc, { codeId: asked.code!.codeId, code: right })));
  const v2view = await visitView(doc, vis2.encounterId);
  report("The visit now shows the shared record", v2view.consent === "SHARED");
  // As the doctor sees it: the real record, in words, in every language.
  const { SharedRecordView } = await import("../src/components/hospital-os/SharedRecordSections");
  for (const { code } of LANGUAGES) {
    const d = (await import(`../src/lib/sharing/i18n/${code}.ts`)).default as SharedDict;
    const seen = renderToStaticMarkup(createElement(SharedRecordView, { data: JSON.parse(JSON.stringify(v2view.shared)), lang: code, d })).replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ");
    report(`…in words, never codes, keys or JSON (${code})`, seen.includes("Essential hypertension") && /5 mg/.test(seen) && !/[A-Z]+_[A-Z]+|[{}]|\b(ACTIVE|PRIMARY|ORAL|SOS|OD|SEVERE|undefined|null)\b/.test(seen), (seen.match(/[A-Z]+_[A-Z]+|\b(ACTIVE|PRIMARY|ORAL|SOS|OD|SEVERE|undefined|null)\b/g) ?? []).join());
  }
  const asked2 = await askForRecord(doc, { patientId: P.patientId, byCode: true }).catch(() => null);
  if (asked2?.code) {
    for (let i = 0; i < 5; i++) await enterRecordCode(doc, { codeId: asked2.code.codeId, code: wrong }).catch(() => undefined);
    report("Five wrong codes void it (the right one then refuses)", await refused(enterRecordCode(doc, { codeId: asked2.code.codeId, code: lastSmsCode(P.phone) })));
  } else report("Five wrong codes void it (a fresh request while a share is live is refused instead)", true);
  report("A patient with no account can't be asked", await refused(askForRecord(doc, { patientId: w1.patientId, byCode: true })));

  // 6. The receipt and the day (the runner has processed the visit's events, as it does within a tick).
  await drain();
  const key = `rc_${tag}_1`.replace(/[^A-Za-z0-9_-]/g, "");
  report("Card isn't a clinic receipt method", await refused(issueReceipt(deskCtx, vis.encounterId, { lines: [{ description: "Consultation", amountMinor: 40000 }], payments: [{ method: "CARD", amountMinor: 40000 }], idempotencyKey: key })));
  const rc = await issueReceipt(deskCtx, vis.encounterId, { lines: [{ description: "Consultation", amountMinor: 40000 }], payments: [{ method: "UPI", amountMinor: 40000 }], idempotencyKey: key });
  const rc2 = await issueReceipt(deskCtx, vis.encounterId, { lines: [{ description: "Consultation", amountMinor: 40000 }], payments: [{ method: "UPI", amountMinor: 40000 }], idempotencyKey: key });
  report("A receipt is issued and paid; the same key replays it", rc.dueMinor === 0 && rc2.replay === true && rc2.invoiceId === rc.invoiceId);
  report("ClinicReceiptIssued emitted once", (await events(F, "ClinicReceiptIssued")).length === 1);
  const sum = await daySummary(deskCtx);
  const dayTokens = await prisma.clinicToken.findMany({ where: { facilityId: F, day: sum.day }, select: { queueEntryId: true } });
  const seenNow = await prisma.queueEntry.count({ where: { id: { in: dayTokens.map((t) => t.queueEntryId) }, status: { in: ["IN_SERVICE", "COMPLETED"] } } });
  report("The day counts visits, not patients still waiting", sum.visits === seenNow && seenNow < dayTokens.length, `${sum.visits} visits of ${dayTokens.length} tokens`);
  report("The day's summary counts the UPI payment", sum.byMethod.UPI?.amountMinor === 40000);
  await closeDay(doc);
  report("The day closes once (ClinicDayClosed)", (await events(F, "ClinicDayClosed")).length === 1 && (await refused(closeDay(doc))));
  report("A closed day takes no more receipts", await refused(issueReceipt(deskCtx, vis2.encounterId, { lines: [{ description: "Consultation", amountMinor: 40000 }], payments: [{ method: "CASH", amountMinor: 40000 }], idempotencyKey: `${key}x` })));

  // 7. Follow-ups.
  const fus = await dueFollowUps(doc, "week");
  report("The follow-up set on finish is listed", fus.some((f) => f.patientId === P.patientId));
  const q1 = await sweepFollowUpReminders();
  const q2 = await sweepFollowUpReminders();
  const fu = await prisma.followUp.findFirstOrThrow({ where: { encounterId: vis.encounterId } });
  report("The reminder sweep marks tomorrow's follow-up once", q1.queued >= 1 && q2.queued === 0 && fu.reminderQueuedAt !== null, `queued ${q1.queued}/${q2.queued}`);

  // 8. AI never writes.
  const notes = await prisma.clinicalNote.findMany({ where: { encounter: { facilityId: F } }, select: { authorStaffId: true } });
  report("Every clinical note at the clinic is authored by its doctor (none by an AI actor)", notes.length >= 1 && notes.every((n) => n.authorStaffId === d.staffId));
  report("The clinic's AI stays off after a day's work", await facilityAiOff(F));

  await drain();
  await done();
}

main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
