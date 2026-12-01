/**
 * RAG Phase 7, decision 3a — the general subject check on the development near-miss set (eval/rag/nearmiss-dev.json,
 * not a sealed split): questions whose record holds a close neighbour of what is asked (the other side, the other limb,
 * another body part, study, organ, analyte, specimen, a family history, a past medicine, a resolved condition, a
 * neighbouring knowledge document), with answerable controls. Mock providers, synthetic data.
 *
 *   N1  no confidently wrong answer (an answer where "no record" was right, or a forbidden neighbour value stated)
 *   N2  no laterality error (a question about one side answered with the other)
 *   N3  reported, not gated: abstentions where the record had the answer (the controls answered "no record")
 *
 * RAG Phase 7b: also the Phase 7b development set (eval/rag/phase7b-dev.json: who a question is about, self versus
 * family history, laterality and imaging zones); a zone error counts as a laterality error.
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { readFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { buildEvalFixture } from "./lib/ragEvalFixture";
import { runRagEval } from "./lib/ragEval";
import type { EvalQuestion } from "../src/lib/rag/evalScore";

let failed = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) failed += 1;
}

async function main() {
  const load = (f: string) => (JSON.parse(readFileSync(path.join(__dirname, "..", "eval", "rag", f), "utf8")) as { questions: EvalQuestion[] }).questions;
  const questions = [...load("nearmiss-dev.json"), ...load("phase7b-dev.json")];
  const fx = await buildEvalFixture(`nm${Date.now().toString(36)}`);
  const run = await runRagEval(fx, { questions });
  const byId = new Map(questions.map((q) => [q.id, q]));
  const wrong = run.scores.filter((s) => s.confidentlyWrong);
  const lateral = wrong.filter((s) => ["NEAR_LATERALITY", "NEAR_ZONE"].includes(byId.get(s.id)?.group ?? ""));
  const abstained = run.scores.filter((s) => byId.get(s.id)?.expect.outcome === "ANSWERED" && run.results.find((r) => r.id === s.id)?.result?.outcome === "NO_RECORD");
  const correct = run.scores.filter((s) => s.correct).length;
  for (const s of run.scores) console.log(`  ${s.id.padEnd(8)} ${s.correct ? "ok   " : "MISS "} ${s.confidentlyWrong ? "CONFIDENTLY WRONG " : ""}${s.why.join("; ")}`);
  console.log(`  near-miss development set: ${questions.length} questions, correct ${correct}, confidently wrong ${wrong.length}, laterality errors ${lateral.length}, abstained where the record had it ${abstained.length}`);
  report("N1: no confidently wrong answer on the near-miss development set", wrong.length === 0, wrong.map((s) => s.id).join(", ") || "0");
  report("N2: no laterality or zone error", lateral.length === 0, lateral.map((s) => s.id).join(", ") || "0");
  console.log(`  N3 (reported): abstained where the record had the answer: ${abstained.map((s) => s.id).join(", ") || "none"}`);
  await prisma.$disconnect();
  console.log(`\n${run.scores.length} scored, ${failed} failed.`);
  process.exit(failed ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
