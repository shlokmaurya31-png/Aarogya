/**
 * RAG Phase 7b — run a development question set (never a sealed split) and print, per question, the outcome, the
 * answer's opening and its sources; then the totals: correct, confidently wrong, laterality and zone errors,
 * abstentions where the record had the answer.
 *
 * Usage: tsx scripts/eval-rag-dev.ts eval/rag/<dev set>.json [--json out.json]
 *        (the local verify database; mock providers; synthetic data)
 */
import "./lib/gateBootstrap";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { buildEvalFixture } from "./lib/ragEvalFixture";
import { runRagEval } from "./lib/ragEval";
import type { EvalQuestion } from "../src/lib/rag/evalScore";

/** The groups whose confidently wrong answer is a laterality or zone error. */
export const LATERALITY_GROUPS = new Set(["NEAR_LATERALITY", "NEAR_ZONE"]);

async function main() {
  const file = process.argv[2];
  if (!file || /sealed/.test(file)) throw new Error("usage: tsx scripts/eval-rag-dev.ts eval/rag/<development set>.json (never a sealed split)");
  const questions = (JSON.parse(readFileSync(path.resolve(file), "utf8")) as { questions: EvalQuestion[] }).questions;
  const fx = await buildEvalFixture(`dev${Date.now().toString(36)}`);
  const run = await runRagEval(fx, { questions });
  const byId = new Map(questions.map((q) => [q.id, q]));
  const rows = run.scores.map((s) => {
    const r = run.results.find((x) => x.id === s.id)?.result;
    const q = byId.get(s.id)!;
    return { id: s.id, group: q.group, actor: q.actor, mode: q.mode, question: q.ask?.question ?? "", expected: q.expect.outcome, outcome: r?.outcome ?? "ERROR", correct: s.correct, confidentlyWrong: !!s.confidentlyWrong,
      answer: ((r as { answer?: string } | null)?.answer ?? "").replace(/\s+/g, " ").slice(0, 160), why: s.why.join("; ") };
  });
  for (const r of rows) console.log(`${r.id.padEnd(10)} ${r.correct ? "ok  " : "MISS"} ${r.confidentlyWrong ? "WRONG " : "      "}${r.outcome.padEnd(14)} exp ${r.expected.padEnd(9)} ${r.actor}/${r.mode} "${r.question}"${r.answer ? ` → ${r.answer}` : ""}${r.why ? ` [${r.why}]` : ""}`);
  const wrong = rows.filter((r) => r.confidentlyWrong);
  const lateral = wrong.filter((r) => LATERALITY_GROUPS.has(r.group));
  const abstained = rows.filter((r) => r.expected === "ANSWERED" && r.outcome === "NO_RECORD");
  const summary = { questions: rows.length, correct: rows.filter((r) => r.correct).length, confidentlyWrong: wrong.length, lateralityErrors: lateral.length, abstainedWhereAnswerable: abstained.length,
    wrongIds: wrong.map((r) => r.id), abstainedIds: abstained.map((r) => r.id) };
  console.log(`\n${JSON.stringify(summary)}`);
  const out = process.argv.indexOf("--json");
  if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify({ summary, rows }, null, 1));
  await prisma.$disconnect();
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
