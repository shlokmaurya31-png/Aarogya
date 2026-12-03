/**
 * The Phase 8 real-provider plan as one command (docs/PHASE8_REAL_PROVIDER_PLAN.md): the six steps, in order, stopping
 * at the first that doesn't pass. Each step is a command; `runPhase8` takes the runner, so the orchestration itself is
 * tested without running anything (phase8Plan.test.ts).
 *
 *   1 contract     provider:contract:real (every request shape against the real APIs)
 *   2 eval         eval:rag:real, then eval:rag:indic (real answers, embeddings and reranker on the synthetic set)
 *   3 held-out     the Phase 8 held-out split, ONCE (npm run phase8:sealed, defined in package.json: only
 *                  scripts/eval-rag-sealed.ts reads a held-out split). REAL TRANSPORT ONLY: never on mocks, so a test of
 *                  this harness can't spend or read it
 *   4 embeddings   the Indic benchmark with vectors made on Mumbai hardware (PHASE8_VECTORS: comma-separated files from
 *                  scripts/indic-embed.py on that machine); without them the step is PENDING and the run stops there
 *   5 tokens       bench:rag:tokens (the estimate), compared by the caller with what the providers counted in step 2
 *   6 languages    the per-language results from steps 2 and 4: recall@8 >= 0.85 and confidently wrong 0 per language,
 *                  the evidence a language's switch is turned on with (two-person, in the console)
 *
 * Mock transport (testing the harness): step 1 on the contract's mock transport; steps 2 and 5 on the mock providers;
 * steps 3, 4 and 6 are SKIPPED ("real providers only"), never run.
 */
export type Phase8Transport = "real" | "mock";
export type StepStatus = "PASS" | "FAIL" | "PENDING" | "SKIPPED" | "NOT_RUN";
export interface StepResult { step: number; name: string; status: StepStatus; commands: string[]; detail: string; ms: number }
export interface Phase8Step { step: number; name: string; commands: (t: Phase8Transport, env: Record<string, string | undefined>) => string[][] | { pending: string } | { skipped: string } }

export const PHASE8_STEPS: Phase8Step[] = [
  { step: 1, name: "provider contract against the real API", commands: (t) => [["npm", "run", "provider:contract:real", ...(t === "mock" ? ["--", "--mock"] : [])]] },
  { step: 2, name: "eval:rag and eval:rag:indic with real models", commands: (t) => (t === "real" ? [["npm", "run", "eval:rag:real"], ["npm", "run", "eval:rag:indic"]] : [["npm", "run", "eval:rag"], ["npm", "run", "eval:rag:indic"]]) },
  { step: 3, name: "the Phase 8 held-out split, once", commands: (t) => (t === "real" ? [["npm", "run", "phase8:sealed"]] : { skipped: "real providers only: a held-out split is spent once, on the real run, and never on mocks" }) },
  {
    step: 4, name: "the embedding comparison on Mumbai hardware",
    commands: (t, env) => {
      if (t !== "real") return { skipped: "real providers only (vectors made on Mumbai hardware)" };
      const files = (env.PHASE8_VECTORS ?? "").split(",").map((f) => f.trim()).filter(Boolean);
      if (!files.length) return { pending: "set PHASE8_VECTORS to the vectors files scripts/indic-embed.py wrote on the Mumbai machine" };
      return [["npm", "run", "eval:rag:indic", "--", ...files.flatMap((f) => ["--vectors", f])]];
    },
  },
  { step: 5, name: "token calibration", commands: () => [["npm", "run", "bench:rag:tokens"]] },
  { step: 6, name: "the per-language evaluations", commands: (t) => (t === "real" ? [["npm", "run", "eval:rag:indic"]] : { skipped: "real providers only: a language is judged on real models" }) },
];

export type Runner = (cmd: string[]) => Promise<{ code: number; output: string }>;

export async function runPhase8(opts: { transport: Phase8Transport; env: Record<string, string | undefined>; run: Runner; now?: () => number }): Promise<StepResult[]> {
  const now = opts.now ?? Date.now;
  const results: StepResult[] = [];
  let stopped = false;
  for (const s of PHASE8_STEPS) {
    const t0 = now();
    if (stopped) { results.push({ step: s.step, name: s.name, status: "NOT_RUN", commands: [], detail: "an earlier step didn't pass", ms: 0 }); continue; }
    const plan = s.commands(opts.transport, opts.env);
    if ("skipped" in plan) { results.push({ step: s.step, name: s.name, status: "SKIPPED", commands: [], detail: plan.skipped, ms: 0 }); continue; }
    if ("pending" in plan) { results.push({ step: s.step, name: s.name, status: "PENDING", commands: [], detail: plan.pending, ms: 0 }); stopped = true; continue; }
    let status: StepStatus = "PASS";
    let detail = "";
    for (const cmd of plan) {
      const r = await opts.run(cmd);
      detail = r.output.trim().split("\n").slice(-3).join(" / ").slice(0, 300);
      if (r.code === 2) { status = "PENDING"; break; }
      if (r.code !== 0) { status = "FAIL"; break; }
    }
    results.push({ step: s.step, name: s.name, status, commands: plan.map((c) => c.join(" ")), detail, ms: now() - t0 });
    if (status !== "PASS") stopped = true;
  }
  return results;
}
