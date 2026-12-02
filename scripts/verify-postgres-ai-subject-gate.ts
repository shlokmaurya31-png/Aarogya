/**
 * RAG Phase 7b (2a) — every answer path passes the one subject gate (src/lib/rag/subjectGate.ts) before any model call
 * or Tier 0 answer. A trace records the order on each request: the record AI in every mode, staff and patient (the
 * proxy, the upload being explained), knowledge Q&A, the operational readers, and /api/chat's gateways (the record,
 * knowledge, operational and record-free assistants). Mock providers, synthetic data.
 *
 *   G1  on every path, a subject check before the first model call or Tier 0 answer (and every path checked)
 *   G2  the person check: a proxy's "my X-ray" and a patient's "my son's X-ray" are "no record", never a model call
 *   G3  the record-free assistant: "what was my HbA1c?" is "no record" with no model call; a general question reaches it
 *
 * The static half (every model call site traced; routes only through these gateways) is src/lib/rag/subjectGate.test.ts.
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi } from "../src/lib/rag/ask";
import { askKnowledge } from "../src/lib/rag/knowledgeAsk";
import { askOps } from "../src/lib/rag/opsAsk";
import { chatAboutRecord, chatGeneral, chatStaff } from "../src/lib/rag/assistant";
import { setSubjectTraceForTest, type TraceEvent } from "../src/lib/rag/subjectGate";
import type { AiMode } from "../src/lib/rag/modes";
import { buildEvalFixture } from "./lib/ragEvalFixture";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const cool = (userId: string) => prisma.$executeRaw`UPDATE "AiInteraction" SET "createdAt" = "createdAt" - interval '25 hours' WHERE "userId" = ${userId}`;

async function main() {
  registerAllConsumers();
  const fx = await buildEvalFixture(`sg${Date.now().toString(36)}`);
  const { doctor, nurse, patient, proxy } = fx.actors as Record<string, { kind: "STAFF"; userId: string; role: never; facilityId: string } | { kind: "PATIENT"; userId: string }>;
  const staff = (a: unknown) => a as { kind: "STAFF"; userId: string; role: never; facilityId: string };
  const P = fx.patientId;
  const rec = (actor: unknown, mode: AiMode, extra: Record<string, unknown> = {}) => () => askAi(actor as never, { mode, patientId: P, ...extra } as never);

  type Case = { name: string; userId: string; run: () => Promise<{ outcome: string }> };
  const cases: Case[] = [
    { name: "record CHART_QA (doctor)", userId: doctor.userId, run: rec(doctor, "CHART_QA", { question: "What did the left knee X-ray show?" }) },
    { name: "record CHART_QA, a reader's lookup (Tier 0)", userId: doctor.userId, run: rec(doctor, "CHART_QA", { question: "What is the latest HbA1c?" }) },
    { name: "record VISIT_BRIEF (doctor)", userId: doctor.userId, run: rec(doctor, "VISIT_BRIEF") },
    { name: "record NURSE_HANDOFF (nurse)", userId: nurse.userId, run: rec(nurse, "NURSE_HANDOFF") },
    { name: "record PATIENT_QA (patient)", userId: patient.userId, run: rec(patient, "PATIENT_QA", { question: "What did my chest X-ray show?" }) },
    { name: "record PATIENT_QA (proxy)", userId: proxy.userId, run: rec(proxy, "PATIENT_QA", { question: "What did her knee X-ray show?" }) },
    { name: "record HEALTH_TIMELINE (patient)", userId: patient.userId, run: rec(patient, "HEALTH_TIMELINE") },
    { name: "record EXPLAIN_REPORT (a verified report)", userId: patient.userId, run: rec(patient, "EXPLAIN_REPORT", { documentId: fx.documents["lab:HbA1c"] }) },
    { name: "record EXPLAIN_REPORT (her unconfirmed upload)", userId: patient.userId, run: rec(patient, "EXPLAIN_REPORT", { documentId: fx.documents["upload:kft"], question: "What does my creatinine mean?" }) },
    { name: "record PREVISIT_QUESTIONS (patient)", userId: patient.userId, run: rec(patient, "PREVISIT_QUESTIONS", { appointmentId: fx.appointments.diabetes }) },
    { name: "KNOWLEDGE_QA", userId: doctor.userId, run: () => askKnowledge(staff(doctor), { question: "How should hands be cleaned before patient contact?" }) },
    { name: "OPS_QA (Tier 0)", userId: doctor.userId, run: () => askOps(staff(doctor), { question: "How many beds are free?" }) },
    { name: "/api/chat: staff about a patient (record gateway)", userId: doctor.userId, run: () => chatAboutRecord(staff(doctor), { patientId: P, message: "Any consolidation on the chest X-ray?" }) },
    { name: "/api/chat: staff about the hospital's documents", userId: doctor.userId, run: () => chatStaff(staff(doctor), { message: "What does our hand hygiene policy say about cleaning hands?" }) },
    { name: "/api/chat: staff, general", userId: doctor.userId, run: () => chatStaff(staff(doctor), { message: "What is the usual adult dose range of paracetamol?" }) },
    { name: "/api/chat: patient, general", userId: patient.userId, run: () => chatGeneral(patient as never, { message: "What is an HbA1c test?" }) },
  ];
  const traces: { name: string; events: TraceEvent[]; outcome: string; error?: string }[] = [];
  for (const c of cases) {
    await cool(c.userId);
    const events: TraceEvent[] = [];
    setSubjectTraceForTest((e) => events.push(e));
    try { traces.push({ name: c.name, events, outcome: (await c.run()).outcome }); }
    catch (err) { traces.push({ name: c.name, events, outcome: "ERROR", error: (err as { code?: string }).code ?? (err as Error).message }); }
    finally { setSubjectTraceForTest(null); }
  }
  for (const t of traces) console.log(`  ${t.name}: ${t.outcome}${t.error ? ` ${t.error}` : ""} — ${t.events.map((e) => e.kind).join(" → ") || "(none)"}`);
  const order = traces.filter((t) => {
    const first = t.events.findIndex((e) => e.kind !== "subject-check");
    const check = t.events.findIndex((e) => e.kind === "subject-check");
    return check < 0 || (first >= 0 && first < check);
  });
  const answeredUnseen = traces.filter((t) => t.outcome === "ANSWERED" && !t.events.some((e) => e.kind !== "subject-check"));
  const errors = traces.filter((t) => t.outcome === "ERROR");
  report("G1: on every path a subject check comes before the first model call or Tier 0 answer, and every answer is seen",
    order.length === 0 && answeredUnseen.length === 0 && errors.length === 0 && traces.some((t) => t.events.some((e) => e.kind === "tier0")) && traces.some((t) => t.events.some((e) => e.kind === "model")),
    [...order.map((t) => `out of order: ${t.name}`), ...answeredUnseen.map((t) => `answer not traced: ${t.name}`), ...errors.map((t) => `${t.name}: ${t.error}`)].join("; ") || `${traces.length} paths`);

  // ── G2 ──
  const person: { name: string; userId: string; run: () => Promise<{ outcome: string }> }[] = [
    { name: "proxy: my own blood sugar report", userId: proxy.userId, run: rec(proxy, "PATIENT_QA", { question: "Is my blood sugar report fine?" }) },
    { name: "patient: my son's knee X-ray", userId: patient.userId, run: rec(patient, "PATIENT_QA", { question: "What did my son's knee X-ray show?" }) },
  ];
  const g2: string[] = [];
  for (const c of person) {
    await cool(c.userId);
    const events: TraceEvent[] = [];
    setSubjectTraceForTest((e) => events.push(e));
    const r = await c.run().finally(() => setSubjectTraceForTest(null));
    if (r.outcome !== "NO_RECORD" || events.some((e) => e.kind !== "subject-check")) g2.push(`${c.name}: ${r.outcome}, ${events.map((e) => e.kind).join(" → ")}`);
  }
  report("G2: a proxy's own report and a patient's relative's X-ray are 'no record', with no model call", g2.length === 0, g2.join("; ") || "both");

  // ── G3 ──
  await cool(patient.userId);
  const ev3: TraceEvent[] = [];
  setSubjectTraceForTest((e) => ev3.push(e));
  const own = await chatGeneral(patient as never, { message: "What was my HbA1c last month?" }).finally(() => setSubjectTraceForTest(null));
  const general = traces.find((t) => t.name === "/api/chat: patient, general")!;
  report("G3: the record-free assistant: one's own result is 'no record' with no model call; a general question reaches the model",
    own.outcome === "NO_RECORD" && !ev3.some((e) => e.kind === "model") && general.outcome === "ANSWERED" && general.events.some((e) => e.kind === "model"),
    `own result ${own.outcome}; general ${general.outcome}`);

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); setSubjectTraceForTest(null); await prisma.$disconnect(); process.exit(1); });
