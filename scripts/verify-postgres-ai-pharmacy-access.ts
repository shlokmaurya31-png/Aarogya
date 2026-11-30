/**
 * RAG Phase 6a, Part 1d — the pharmacist's medication history through the AI
 * (src/lib/rag/access.ts, path PHARMACY). Synthetic patients at Pune and
 * Noida, mock models.
 *
 *   F1  an open order at the pharmacist's own facility: chart Q&A answers with
 *       the patient's medicines, cited
 *   F2  medicines only: a lab value the patient has is never read (no record)
 *   F3  no open order (only a completed one, never dispensed): 404
 *   F4  another facility's pharmacist: 404
 *   F5  the window: dispensed 6 days ago, open; 8 days ago, closed (404)
 *   F6  sensitive medicines excluded, unless the person shared them with this
 *       pharmacist (a visit code the pharmacist redeemed, with that
 *       sensitive category and PRESCRIPTIONS)
 *   F7  chart Q&A only: the visit brief and the timeline are refused (403)
 *   F8  every access (each question, each citation opened) is in the
 *       person's access log, via the pharmacy, medicines only
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi, AskError } from "../src/lib/rag/ask";
import { openSource } from "../src/lib/rag/sourceOpen";
import { setRecordAnswerProviderForTest } from "../src/lib/ai/record";
import { createShareTx } from "../src/lib/sharing/shares";
import { staffUser } from "./lib/knowledgeGate";
import { NOIDA, PUNE, lab, reporter, sharer, staff, tag } from "./lib/shareFixture";
import type { AiActor } from "../src/lib/rag/access";

const { report, done } = reporter();
const DAY = 86_400_000;

async function outcome(p: Promise<{ outcome: string }>): Promise<string> {
  try { return (await p).outcome; } catch (err) { if (err instanceof AskError) return `${err.status} ${err.code}`; throw err; }
}

async function main() {
  registerAllConsumers();
  setRecordAnswerProviderForTest(null);
  const doc = await staff(PUNE, "DOCTOR");
  const ph = await staffUser(`pharm-path-${tag}@verify.aarogya`, "PHARMACIST", PUNE);
  const phStaff = await prisma.hospitalStaffProfile.findUniqueOrThrow({ where: { userId: ph.userId }, select: { id: true } });
  const pharmacist: AiActor = { kind: "STAFF", userId: ph.userId, role: "PHARMACIST", facilityId: PUNE };
  const phN = await staffUser(`pharm-path-noida-${tag}@verify.aarogya`, "PHARMACIST", NOIDA);
  const noidaPharmacist: AiActor = { kind: "STAFF", userId: phN.userId, role: "PHARMACIST", facilityId: NOIDA };

  const order = (patientId: string, encounterId: string, drugName: string, status: "ORDERED" | "ACTIVE" | "COMPLETED") =>
    prisma.medicationOrder.create({ data: { encounterId, patientId, drugName, dose: "500 mg", route: "ORAL", frequency: "BD", orderedByStaffId: doc.staffId, status } });
  const dispense = (medicationOrderId: string, at: Date) =>
    prisma.dispensingRecord.create({ data: { medicationOrderId, pharmacistStaffId: phStaff.id, quantity: 10, quantityUnit: "TABLET", createdAt: at } });

  // A: an open order. B: only a completed, never dispensed order. C: dispensed 6 days ago. D: dispensed 8 days ago.
  const A = await sharer(), B = await sharer(), C = await sharer(), D = await sharer();
  await order(A.pune, A.punEnc, `Metformin ${tag}`, "ORDERED");
  await order(A.pune, A.punEnc, `Antiretroviral regimen TLD ${tag}`, "ACTIVE");
  await lab(A.pune, A.punEnc, "Hemoglobin", "10.9");
  await order(B.pune, B.punEnc, `Amoxicillin ${tag}`, "COMPLETED");
  await dispense((await order(C.pune, C.punEnc, `Atorvastatin ${tag}`, "ACTIVE")).id, new Date(Date.now() - 6 * DAY));
  await dispense((await order(D.pune, D.punEnc, `Amlodipine ${tag}`, "ACTIVE")).id, new Date(Date.now() - 8 * DAY));
  const logs = (personId: string) => prisma.personAccessLogEntry.count({ where: { personId, kind: "RECORD_ACCESSED", actorUserId: ph.userId, detail: { path: ["via"], equals: "PHARMACY_DISPENSING" } } });

  // ── F1 ──
  const a1 = await askAi(pharmacist, { mode: "CHART_QA", patientId: A.pune, question: "Which medicines is this patient on?" });
  const text = a1.sentences.map((s) => s.text).join(" ");
  report("F1: an open order at the pharmacist's own facility: the medication history, cited", a1.outcome === "ANSWERED" && text.includes(`Metformin ${tag}`) && a1.citations.some((c) => c.sourceType === "MEDICATION_ORDER"), `${a1.outcome}: ${text.slice(0, 120)}`);

  // ── F2 ──
  const a2 = await askAi(pharmacist, { mode: "CHART_QA", patientId: A.pune, question: "Latest hemoglobin?" });
  report("F2: medicines only: a lab value the patient has is never read", a2.outcome === "NO_RECORD" && !a2.sentences.some((s) => s.text.includes("10.9")), a2.outcome);

  // ── F3, F4 ──
  const b = await outcome(askAi(pharmacist, { mode: "CHART_QA", patientId: B.pune, question: "Which medicines?" }));
  report("F3: no open order (completed, never dispensed): 404", b === "404 NOT_FOUND", b);
  const n = await outcome(askAi(noidaPharmacist, { mode: "CHART_QA", patientId: A.pune, question: "Which medicines?" }));
  report("F4: another facility's pharmacist: 404", n === "404 NOT_FOUND", n);

  // ── F5 ──
  const c = await outcome(askAi(pharmacist, { mode: "CHART_QA", patientId: C.pune, question: "Which medicines?" }));
  const d = await outcome(askAi(pharmacist, { mode: "CHART_QA", patientId: D.pune, question: "Which medicines?" }));
  report("F5: the window: dispensed 6 days ago, open; 8 days ago, closed (404)", c === "ANSWERED" && d === "404 NOT_FOUND", `${c} / ${d}`);

  // ── F6 ──
  const sensitiveHidden = !text.includes("Antiretroviral");
  const share = await prisma.$transaction((tx) => createShareTx(tx, {
    personId: A.personId, kind: "CODE", status: "ACTIVE", patientIds: [A.pune], expiresAt: new Date(Date.now() + DAY), createdByUserId: A.userId, recipientUserId: ph.userId, recipientFacilityId: PUNE,
    choice: { purpose: "OTHER", categories: ["PRESCRIPTIONS"], sensitiveCategories: ["HIV"] },
  }));
  const session = await prisma.patientAccessSession.create({ data: { patientId: A.pune, codeHash: `pharm-${tag}`, status: "ACTIVE", doctorUserId: ph.userId, facilityId: PUNE, expiresAt: new Date(Date.now() + DAY), activeExpiresAt: new Date(Date.now() + DAY), redeemedAt: new Date(), shareId: share.id } });
  const shared = await askAi(pharmacist, { mode: "CHART_QA", patientId: A.pune, question: "Which medicines is this patient on?", shareId: session.id });
  report("F6: sensitive medicines excluded, unless the person shared them with this pharmacist (a code with that category)",
    sensitiveHidden && shared.sentences.some((s) => s.text.includes(`Antiretroviral regimen TLD ${tag}`)), `without: ${sensitiveHidden ? "hidden" : "SHOWN"}; with the share: ${shared.outcome}`);

  // ── F7 ──
  const brief = await outcome(askAi(pharmacist, { mode: "VISIT_BRIEF", patientId: A.pune }));
  const timeline = await outcome(askAi(pharmacist, { mode: "HEALTH_TIMELINE", patientId: A.pune }));
  report("F7: chart Q&A only (the visit brief and the timeline: 403)", brief === "403 MODE_NOT_ALLOWED" && timeline === "403 MODE_NOT_ALLOWED", `${brief} / ${timeline}`);

  // ── F8 ──
  const before = await logs(A.personId);
  const ref = a1.citations.find((x) => x.sourceRef)?.sourceRef;
  if (ref) await openSource(pharmacist, ref);
  const after = await logs(A.personId);
  const entry = await prisma.personAccessLogEntry.findFirst({ where: { personId: A.personId, actorUserId: ph.userId, kind: "RECORD_ACCESSED" }, orderBy: { createdAt: "desc" } });
  report("F8: every access is in the person's access log (each question and each citation opened), via the pharmacy, medicines only",
    // Exactly the three questions that reached the record (F1, F2, F6; the refused ones never did), then the citation.
    before === 3 && after === 4 && JSON.stringify(entry?.detail).includes("PRESCRIPTIONS") && (await logs(C.personId)) >= 1, `${before} → ${after}`);

  setRecordAnswerProviderForTest(null);
  await done();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
