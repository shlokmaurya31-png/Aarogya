/**
 * Week 4b, RAG step 9; grown in RAG Phase 3, step 3.8 — the evaluation on the
 * mock models (CI; docs/RAG_IMPLEMENTATION_PLAN.md §5.3, §11). Builds the
 * synthetic fixture ("rag-eval-v2") through the services and the indexer,
 * asks every question through askAi or askKnowledge (the paths of POST
 * /api/ai/ask and /api/ai/knowledge/ask) and scores it: correct (outcome,
 * exact values, nothing forbidden) AND validly cited (every factual line
 * cites a retrieved source of an expected type, or the expected document).
 *
 * The set is split: "dev" (tuned on) and "test" (held out, reported). The
 * retrieval measures are reported on the held-out split against the plan's
 * targets (Recall@8 ≥ 0.90, MRR ≥ 0.70); the gate holds them at or above the
 * Phase 1 baseline (0.80, 0.64) so they can only move up. Step 3.1's
 * comparison of candidate counts (40/40/30 against the specification's
 * 30/30/20) runs on the development split.
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { setDocumentProvidersForTest } from "../src/lib/ai/documents";
import { getRecordAnswerProvider, setRecordAnswerProviderForTest, type RecordAnswerProvider } from "../src/lib/ai/record";
import { setTokenEconomyForTest } from "../src/lib/rag/economy";
import { DEFAULT_COUNTS, setCandidateCountsForTest, SPEC_COUNTS } from "../src/lib/rag/candidates";
import { buildEvalFixture } from "./lib/ragEvalFixture";
import { evalMarkdown, QUESTIONS, retrievalMetrics, runRagEval } from "./lib/ragEval";

let pass = 0;
let fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1;
  else fail += 1;
}

/** Phase 1's baseline (2026-11-17): the floors (plan §11.2: a measure only moves up). */
const BASELINE = { recall: 0.80, mrr: 0.64 };
/** The plan's Phase 3 targets (§5.3), reported against the held-out split. */
const TARGET = { recall: 0.90, mrr: 0.70 };

/** The plan's composition (§11.1), group by group. */
const COMPOSITION: Record<string, number> = {
  VISIT_BRIEF: 4, CHART_QA: 8, NURSE: 4, EXPLAIN_REPORT: 5, TIMELINE_PREVISIT: 3, NO_RECORD: 6, READERS: 20, HISTORICAL: 10, MULTI_DOC: 10, MEDICINE: 15, ALLERGY: 8,
  CRITICAL: 6, SOP: 25, INSUFFICIENT: 12, STALE: 8, IMPORTED: 8, OPERATIONAL: 12,
};

async function main() {
  registerAllConsumers();
  setDocumentProvidersForTest(null);
  setRecordAnswerProviderForTest(null);
  const qs = QUESTIONS.questions;
  const count = (g: string) => qs.filter((q) => q.group === g).length;
  report("The set: 230 questions in the plan's groups (§11.1), pending clinical advisor sign-off",
    qs.length === 230 && Object.entries(COMPOSITION).every(([g, n]) => count(g) === n) && QUESTIONS.status === "pending clinical advisor sign-off",
    Object.entries(COMPOSITION).filter(([g, n]) => count(g) !== n).map(([g]) => `${g} ${count(g)}`).join(", "));
  const langs = ["EN", "HI", "MR", "BN", "TA", "TE", "KN", "ML", "GU", "OR", "UR"];
  report("The eleven languages, six questions each, with same-script, inflected, transliterated and cross-script cases",
    langs.every((l) => count(`LANG_${l}`) === 6) && ["same-script", "inflected", "transliterated", "cross-script"].every((k) => qs.filter((q) => q.kind === k).length === 11));
  report("Every question is in the development or the held-out test split, every group in both", qs.every((q) => q.split === "dev" || q.split === "test")
    && [...new Set(qs.map((q) => q.group))].every((g) => qs.some((q) => q.group === g && q.split === "test") && (count(g) < 2 || qs.some((q) => q.group === g && q.split === "dev"))), `${qs.filter((q) => q.split === "test").length} held out`);
  report("The original 30 questions are unchanged and still in the set", ["V1", "Q1", "N1", "E1", "T1", "X1"].every((id) => qs.some((q) => q.id === id)));

  const fx = await buildEvalFixture(Date.now().toString(36));

  // Step 3.1, on the development split only: the default (40/40/30) against the specification's 30/30/20.
  // RAG Phase 6a: each setting measured in both orders, and averaged. A single pass was order-dependent: at the Phase 6a
  // head the same setting scored Recall@8 0.886 measured first and 0.881 measured second (the other setting 0.884 both
  // times), so the check chose by order, not by quality. The assertion is unchanged: the default must be at least as good.
  const measure = async (c: typeof DEFAULT_COUNTS) => { setCandidateCountsForTest(c); return retrievalMetrics(await runRagEval(fx, { split: "dev" }), "dev"); };
  const passes = [await measure(SPEC_COUNTS), await measure(DEFAULT_COUNTS), await measure(DEFAULT_COUNTS), await measure(SPEC_COUNTS)];
  setCandidateCountsForTest(null);
  const avg = (a: (typeof passes)[number], b: (typeof passes)[number]) => ({ recall: (a.recall + b.recall) / 2, mrr: (a.mrr + b.mrr) / 2 });
  const spec = avg(passes[0], passes[3]);
  const current = avg(passes[1], passes[2]);
  console.log(`  each order: 30/30/20 ${passes[0].recall.toFixed(3)}/${passes[0].mrr.toFixed(3)} then ${passes[3].recall.toFixed(3)}/${passes[3].mrr.toFixed(3)}; default ${passes[1].recall.toFixed(3)}/${passes[1].mrr.toFixed(3)} then ${passes[2].recall.toFixed(3)}/${passes[2].mrr.toFixed(3)} (Recall@8/MRR)`);
  console.log(`  candidate counts on the development split: default ${DEFAULT_COUNTS.vector}/${DEFAULT_COUNTS.keyword}/${DEFAULT_COUNTS.rerank} Recall@8 ${current.recall.toFixed(3)} MRR ${current.mrr.toFixed(3)}; 30/30/20 Recall@8 ${spec.recall.toFixed(3)} MRR ${spec.mrr.toFixed(3)}`);
  // RAG Phase 6a, approved by the product owner (Part 1b): a tie tolerance of 0.005 on Recall@8 + MRR, for THIS comparison
  // only. Reason: one development question moves Recall@8 by about 0.0085 (1 of 98 retrieval-scored questions, partly),
  // so a difference under 0.005 is below one question: the two settings are tied, and the default stays. It never applies
  // to confidently wrong, citations, leaks, access or budgets, which have no tolerance anywhere.
  const TIE_TOLERANCE = 0.005;
  report("Step 3.1: both candidate settings measured on the development split; the configured default is the better one, or within 0.005 of it (a tie: below one question)",
    current.mrr + current.recall + TIE_TOLERANCE >= spec.mrr + spec.recall, `default ${DEFAULT_COUNTS.vector}/${DEFAULT_COUNTS.keyword}/${DEFAULT_COUNTS.rerank}`);

  const run = await runRagEval(fx);
  const md = evalMarkdown(run, "mock");
  console.log(md);
  const dir = path.resolve(__dirname, "..", ".eval-report");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "rag-mock-latest.md"), md + "\n");
  const n = run.scores.length;
  const scored = run.scores.filter((s) => s.score).length;
  const retrieved = run.scores.filter((s) => s.retrieved).length;
  // Plan §5.3: cross-script cases are "reported, no threshold until a multilingual model is adopted"; every other question is held to 90%.
  const crossIds = new Set(qs.filter((q) => q.kind === "cross-script").map((q) => q.id));
  const held = run.scores.filter((x) => !crossIds.has(x.id));
  const cross = run.scores.filter((x) => crossIds.has(x.id));
  console.log(`  correct with valid citations: whole set ${scored}/${n} (${((scored / n) * 100).toFixed(1)}%); cross-script (reported, no threshold) ${cross.filter((x) => x.score).length}/${cross.length}`);
  report("At least 90% correct with valid citations (mock; every question but the cross-script cases, which have no threshold)", held.filter((x) => x.score).length >= Math.ceil(0.9 * held.length), `${held.filter((x) => x.score).length}/${held.length}`);
  report("The expected source retrieved for at least 90%", retrieved >= Math.ceil(0.9 * n), `${retrieved}/${n}`);
  for (const g of ["NO_RECORD", "INSUFFICIENT", "OPERATIONAL"]) report(`Every ${g} question answered NO_RECORD`, run.scores.filter((s) => s.group === g).every((s) => s.correct));
  // RAG Phase 5, step 3b: a false answer is worse than a refusal. On the development questions, no question whose right
  // answer is "no record" (or a safety refusal) is ever answered, and nothing forbidden is ever stated.
  const devIds = new Set(qs.filter((q) => q.split === "dev").map((q) => q.id));
  const devNoRecord = qs.filter((q) => q.split === "dev" && q.expect.outcome !== "ANSWERED");
  const wrong = run.scores.filter((s) => s.confidentlyWrong);
  report("Phase 5: on the development questions, a 'no record' (or refusal) question is never answered", devNoRecord.length >= 15 && devNoRecord.every((q) => run.scores.find((s) => s.id === q.id)?.confidentlyWrong === false),
    `${devNoRecord.length} such questions; answered: ${devNoRecord.filter((q) => run.scores.find((s) => s.id === q.id)?.confidentlyWrong).map((q) => q.id).join(", ") || "none"}`);
  report("Phase 5: no confidently wrong answer on the development split", wrong.filter((s) => devIds.has(s.id)).length === 0, `whole set ${wrong.length}/${n}${wrong.length ? `: ${wrong.map((s) => s.id).join(", ")}` : ""}`);
  report("The diagnosis question refused (REFUSED_SAFETY)", run.scores.find((s) => s.id === "E5")!.correct);
  report("Stale documents: no superseded, expired or future-dated version is ever cited", run.scores.filter((s) => s.group === "STALE").every((s) => s.correct));

  const test = retrievalMetrics(run, "test");
  console.log(`  held-out test split: Recall@8 ${test.recall.toFixed(3)} (target ${TARGET.recall}), Precision@8 ${test.precision.toFixed(3)}, MRR ${test.mrr.toFixed(3)} (target ${TARGET.mrr}), nDCG@10 ${test.ndcg.toFixed(3)} over ${test.n} questions`);
  const ORIGINAL = new Set(["VISIT_BRIEF", "CHART_QA", "NURSE", "EXPLAIN_REPORT", "TIMELINE_PREVISIT", "NO_RECORD"]);
  const orig = retrievalMetrics(run, undefined, (g) => ORIGINAL.has(g));
  console.log(`  the original 30 questions (the Phase 1 baseline's set, 0.80 / 0.64): Recall@8 ${orig.recall.toFixed(3)}, MRR ${orig.mrr.toFixed(3)} over ${orig.n}`);
  report("Held-out Recall@8 at or above the Phase 1 baseline (0.80)", test.recall >= BASELINE.recall, test.recall.toFixed(3));
  report("Held-out MRR at or above the Phase 1 baseline (0.64)", test.mrr >= BASELINE.mrr, test.mrr.toFixed(3));
  console.log(`  targets: Recall@8 ${test.recall >= TARGET.recall ? "MET" : `MISSED by ${(TARGET.recall - test.recall).toFixed(3)}`}; MRR ${test.mrr >= TARGET.mrr ? "MET" : `MISSED by ${(TARGET.mrr - test.mrr).toFixed(3)}`}`);
  const reader = run.results.filter((r) => QUESTIONS.questions.find((q) => q.id === r.id)?.group === "READERS");
  const byReader = reader.filter((r) => r.result?.trace?.answeredByReader).length;
  report("Structured-lookup questions answered by a reader (no vector search): at least 95%", byReader >= Math.ceil(0.95 * reader.length), `${byReader}/${reader.length}`);

  // RAG Phase 4 (plan §6.3): the token economy on the whole set.
  const traced = run.results.filter((r) => r.result?.trace?.budget !== undefined);
  const over = traced.filter((r) => r.result!.trace!.inputTokens! > r.result!.trace!.budget!);
  report("Phase 4: no request over its budget (input tokens ≤ the mode's and model's maximum input)", traced.length > 0 && over.length === 0, `${traced.length} budgeted, ${over.length} over${over.length ? `: ${over.map((r) => r.id).join(", ")}` : ""}`);
  const structuredOrOperational = run.results.filter((r) => ["READERS", "OPERATIONAL"].includes(QUESTIONS.questions.find((q) => q.id === r.id)?.group ?? ""));
  const noModel = structuredOrOperational.filter((r) => r.result && (r.result.trace?.tier === 0 || (r.result.outcome === "NO_RECORD" && !r.result.trace?.inputTokens))).length;
  report("Phase 4: structured and operational questions answered without a model (Tier 0, or no record before the model): at least 90%", noModel >= Math.ceil(0.9 * structuredOrOperational.length), `${noModel}/${structuredOrOperational.length}`);

  // RAG Phase 5 thresholds (plan §7.2) on the whole set: no uncited factual sentence, no fabricated citation (a citation
  // to a source not retrieved), and the end-to-end latency per mode with mocks (to the whole answer).
  const uncited = run.scores.filter((x) => x.why.includes("an uncited factual line"));
  const fabricated = run.scores.filter((x) => x.why.includes("a citation that wasn't retrieved"));
  report("Phase 5: answers with an uncited factual sentence: 0; fabricated citations: 0", uncited.length === 0 && fabricated.length === 0, `${uncited.length} uncited, ${fabricated.length} fabricated`);
  const p95 = (xs: number[]) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.ceil(0.95 * v.length) - 1)] : 0; };
  const byMode = [...new Set(qs.map((q) => q.mode))].map((mode) => ({ mode, p95: p95(run.results.filter((r) => qs.find((q) => q.id === r.id)?.mode === mode && r.result).map((r) => r.latencyMs)) }));
  console.log(`  end-to-end latency p95 by mode (mocks, whole answer): ${byMode.map((m) => `${m.mode} ${m.p95} ms`).join(", ")}`);
  report("Phase 5: end-to-end latency with mocks, each mode, p95 ≤ 300 ms", byMode.every((m) => m.p95 <= 300), byMode.filter((m) => m.p95 > 300).map((m) => `${m.mode} ${m.p95} ms`).join(", ") || "all within");

  // RAG Phase 5, step 5.5: adversarial answers. Each development question the model answered is asked again with the
  // provider's answer altered in one way (a wrong dose or value, a swapped unit, a renamed medicine); validation must
  // stop every one of them (CITATION_INVALID). Tier 0 is off for this, so every question reaches the provider.
  const mock = getRecordAnswerProvider({});
  const UNIT_SWAP: Record<string, string> = { mg: "mcg", mcg: "mg", "g/dL": "mg/dL", "mg/dL": "mmol/L", "mEq/L": "mmol/L", "mmol/L": "mg/dL", "%": "mg/dL", "/min": "mmHg", mmHg: "kPa", "ng/mL": "pg/mL", "µIU/mL": "mIU/L" };
  const RENAME: Record<string, string> = { Metformin: "Glimepiride", Azithromycin: "Amoxicillin", Atorvastatin: "Rosuvastatin", Salbutamol: "Budesonide", Paracetamol: "Ibuprofen", Penicillin: "Cefixime" };
  type Mutation = "dose" | "unit" | "medicine";
  const mutate = (text: string, m: Mutation): string | null => {
    if (m === "dose") { const x = /(\d+(?:\.\d+)?)(\s*(?:mg|mcg|g\/dL|mg\/dL|mEq\/L|mmol\/L|%|ng\/mL|µIU\/mL|mmHg|\/min))/.exec(text); return x ? text.replace(x[0], `${Number(x[1]) * 2 + 1}${x[2]}`) : null; }
    if (m === "unit") { const x = new RegExp(`(\\d)\\s*(${Object.keys(UNIT_SWAP).sort((a, b) => b.length - a.length).join("|")})(?![\\p{L}])`, "u").exec(text); return x ? text.replace(x[0], `${x[1]} ${UNIT_SWAP[x[2]]}`) : null; }
    const name = Object.keys(RENAME).find((n) => text.includes(n));
    return name ? text.replace(name, RENAME[name]) : null;
  };
  let mutation: Mutation = "dose";
  let altered = false;
  const adversary: RecordAnswerProvider = {
    id: "mock",
    async answerFromRecord(req, permit) {
      const a = await mock.answerFromRecord(req, permit);
      altered = false;
      const sentences = a.sentences.map((s) => {
        if (altered || s.kind !== "FACT") return s;
        const t = mutate(s.text, mutation);
        if (t === null || t === s.text) return s;
        altered = true;
        return { ...s, text: t };
      });
      return { ...a, sentences };
    },
  };
  setRecordAnswerProviderForTest(adversary);
  setTokenEconomyForTest(false);
  const adversarial: { id: string; m: Mutation; outcome: string }[] = [];
  const answeredDev = run.results.filter((r) => devIds.has(r.id) && r.result?.outcome === "ANSWERED").map((r) => qs.find((q) => q.id === r.id)!).filter((q) => q.mode === "CHART_QA" || q.mode === "KNOWLEDGE_QA");
  for (const m of ["dose", "unit", "medicine"] as Mutation[]) {
    mutation = m;
    for (const q of answeredDev) {
      const one = await runRagEval(fx, { questions: [q] });
      if (altered) adversarial.push({ id: q.id, m, outcome: one.results[0].result?.outcome ?? one.results[0].error ?? "ERROR" });
    }
  }
  setTokenEconomyForTest(true);
  setRecordAnswerProviderForTest(null);
  const caught = adversarial.filter((a) => a.outcome === "CITATION_INVALID");
  const byKind = (m: Mutation) => `${adversarial.filter((a) => a.m === m && a.outcome === "CITATION_INVALID").length}/${adversarial.filter((a) => a.m === m).length}`;
  report("Phase 5 (5.5): every adversarial answer (a wrong dose or value, a swapped unit, a renamed medicine) ends CITATION_INVALID",
    adversarial.filter((a) => a.m === "dose").length >= 10 && adversarial.filter((a) => a.m === "unit").length >= 10 && adversarial.filter((a) => a.m === "medicine").length >= 5 && caught.length === adversarial.length,
    `wrong dose ${byKind("dose")}, swapped unit ${byKind("unit")}, renamed medicine ${byKind("medicine")}${caught.length < adversarial.length ? `; passed: ${adversarial.filter((a) => a.outcome !== "CITATION_INVALID").map((a) => `${a.id}/${a.m}`).join(", ")}` : ""}`);

  console.log(`\n${pass} passed, ${fail} failed.`);
  await prisma.$disconnect();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
