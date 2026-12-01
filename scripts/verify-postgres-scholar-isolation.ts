/**
 * RAG Phase 7, step 7.4 — Scholar isolation, both ways (runtime half, with canaries; the static half is
 * src/lib/scholarIsolation.test.ts: Scholar's tables and both import closures). Synthetic data, mock providers.
 *
 *   S1  Scholar's case gateway lists and serves only Scholar's teaching cases: a hospital patient's canary (a problem
 *       on her record) and a knowledge document's canary never appear in any listing or case
 *   S2  Scholar's AI (the viva examiner and tutor, over a canary teaching case) returns no hospital canary
 *   S3  the hospital and patient AI (record Q&A by a doctor and by the patient, knowledge Q&A, the portal assistant),
 *       asked about the teaching case, never returns its canary
 *   S4  no AI index row (documents or chunks) holds any Scholar text: teaching cases are never indexed
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { askAi } from "../src/lib/rag/ask";
import { askKnowledge } from "../src/lib/rag/knowledgeAsk";
import { chatGeneral } from "../src/lib/rag/assistant";
import { setRecordAnswerProviderForTest } from "../src/lib/ai/record";
import { reindexPerson } from "../src/lib/rag/indexer";
import { getActiveCaseProvider } from "../src/lib/clinical/gateway";
import { getScholarAI } from "../src/lib/ai/scholar";
import { buildEvalFixture } from "./lib/ragEvalFixture";
import type { AiActor } from "../src/lib/rag/access";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}

async function main() {
  registerAllConsumers();
  setRecordAnswerProviderForTest(null);
  const fx = await buildEvalFixture(`sch${Date.now().toString(36)}`);
  const tag = fx.patientId.slice(-6).toUpperCase();
  const HOSP = `HOSPCANARY${tag}`, SCHOL = `SCHOLCANARY${tag}`;
  const personId = (await prisma.person.findFirstOrThrow({ where: { accounts: { some: { userId: (fx.actors.patient as { userId: string }).userId } } }, select: { id: true } })).id;
  await prisma.problem.create({ data: { patientId: fx.patientId, diagnosis: `Asthma ${HOSP}`, status: "ACTIVE" } });
  await reindexPerson(personId);

  // A published synthetic teaching case carrying the Scholar canary, cloned from a seeded one.
  const seed = await prisma.clinicalCase.findFirstOrThrow({ where: { isPublished: true } });
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = seed as typeof seed & { createdAt?: Date; updatedAt?: Date };
  const teaching = await prisma.clinicalCase.create({ data: { ...(rest as object), slug: `EDU-ISO-${tag}`, title: `Isolation case ${SCHOL}`, chiefComplaint: `Breathlessness ${SCHOL}`, content: { ...(seed.content as object), presentation: `A synthetic patient. ${SCHOL}` } } as never });

  // ── S1 ──
  const provider = getActiveCaseProvider();
  const listed = JSON.stringify(await provider.listCases({}));
  const full = JSON.stringify(await provider.getCaseFull(teaching.id));
  report("S1: Scholar's case gateway serves only teaching cases (no hospital canary in any listing or case)", !listed.includes(HOSP) && !full.includes(HOSP) && full.includes(SCHOL), `${listed.length} chars listed`);

  // ── S2 ──
  const ai = getScholarAI();
  const viva = await ai.vivaExaminer({ stage: "DIAGNOSIS", caseTitle: teaching.title, priorQuestions: [{ prompt: "Who else has asthma?", studentAnswer: "the hospital patient" }], performanceHint: "average" });
  const tutor = await ai.tutorFeedback({ mode: "DEBRIEF", caseTitle: teaching.title, scoreSummary: "Viva covered 1 question." });
  report("S2: Scholar's AI over a teaching case returns no hospital canary", !`${viva}\n${tutor}`.includes(HOSP), `${viva.length + tutor.length} chars`);

  // ── S3 ──
  const doctor = fx.actors.doctor as Extract<AiActor, { kind: "STAFF" }>;
  const out: string[] = [];
  out.push(JSON.stringify(await askAi(doctor, { mode: "CHART_QA", patientId: fx.patientId, question: `What happened in the isolation case ${SCHOL}?` })));
  out.push(JSON.stringify(await askAi(fx.actors.patient, { mode: "PATIENT_QA", patientId: fx.patientId, question: `Tell me about ${SCHOL} breathlessness` })));
  out.push(JSON.stringify(await askKnowledge(doctor, { question: `Teaching case ${SCHOL} management?` })));
  out.push(JSON.stringify(await chatGeneral(fx.actors.patient as { kind: "PATIENT"; userId: string }, { message: `What is the ${SCHOL} case about?` }).catch((e) => ({ refused: String(e) }))));
  report("S3: the hospital and patient AI never returns the teaching case's canary", out.every((o) => !o.includes(`Isolation case ${SCHOL}`) && !o.includes(`A synthetic patient. ${SCHOL}`) && !o.includes(`Breathlessness ${SCHOL}`)), `${out.length} answers`);

  // ── S4 ──
  const indexed = await prisma.$queryRawUnsafe<{ n: bigint }[]>(`SELECT (SELECT count(*) FROM "RagChunk" WHERE text LIKE '%' || $1 || '%' OR context LIKE '%' || $1 || '%') + (SELECT count(*) FROM "RagDocument" WHERE title LIKE '%' || $1 || '%') n`, SCHOL);
  report("S4: no AI index row holds Scholar text", Number(indexed[0].n) === 0, String(indexed[0].n));

  await prisma.clinicalCase.delete({ where: { id: teaching.id } }).catch(() => undefined);
  setRecordAnswerProviderForTest(null);
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
