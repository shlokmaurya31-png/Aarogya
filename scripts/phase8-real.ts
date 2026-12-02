/**
 * npm run phase8:real [-- --mock]   (docs/PHASE8_REAL_PROVIDER_PLAN.md: the six steps, in order, as one command)
 *
 * Runs the plan's steps 1–6 (src/lib/ai/contract/phase8Plan.ts), stopping at the first that doesn't pass, and writes
 * .verify-report/real/<time>/ (a log per step, summary.json, summary.md). A real run is also appended to
 * eval/rag/real-runs.json, which the console's AI page shows beside the sealed runs.
 *
 *   refuses   without REAL_PROVIDER_CONFIRM=yes, and whenever the real-data switch is on (as provider:contract:real)
 *   --mock    tests the harness: step 1 on the contract's mock transport, steps 2 and 5 on the mock providers, steps 3,
 *             4 and 6 skipped (the sealed split never runs on mocks); nothing is added to the evaluation history
 *
 * Exit 0 every step passed or was skipped; 1 a step failed; 2 refused or a step pending.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { contractRefusal } from "../src/lib/ai/contract/realContract";
import { runPhase8, type Phase8Transport, type Runner } from "../src/lib/ai/contract/phase8Plan";

const ROOT = path.resolve(__dirname, "..");
const LEDGER = path.join(ROOT, "eval", "rag", "real-runs.json");

async function main() {
  const transport: Phase8Transport = process.argv.includes("--mock") ? "mock" : "real";
  const refusal = contractRefusal(process.env, transport);
  if (refusal) { console.error(refusal); process.exitCode = 2; return; }
  const started = new Date();
  const dir = path.join(ROOT, ".verify-report", "real", `${started.toISOString().replace(/[:.]/g, "-")}-${transport}`);
  mkdirSync(dir, { recursive: true });
  let n = 0;
  const run: Runner = (cmd) => new Promise((resolve) => {
    n += 1;
    console.log(`→ ${cmd.join(" ")}`);
    const child = spawn(cmd[0], cmd.slice(1), { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => { writeFileSync(path.join(dir, `${String(n).padStart(2, "0")}-${cmd.slice(2).join("_").replace(/[^a-z0-9:_-]/gi, "")}.log`), out); resolve({ code: code ?? 1, output: out }); });
  });
  const results = await runPhase8({ transport, env: process.env, run });
  const overall = results.some((r) => r.status === "FAIL") ? "FAIL" : results.some((r) => r.status === "PENDING") ? "PENDING" : "PASS";
  const summary = { at: started.toISOString(), transport, overall, steps: results };
  writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary, null, 2));
  const md = [`# phase8:real (${transport})`, "", `- Started: ${started.toISOString()}`, `- Result: **${overall}**`, "", "| Step | Status | Commands | Detail |", "|---|---|---|---|",
    ...results.map((r) => `| ${r.step}. ${r.name} | ${r.status} | ${r.commands.join("; ") || "—"} | ${r.detail.replace(/\|/g, "/")} |`), ""].join("\n");
  writeFileSync(path.join(dir, "summary.md"), md);
  console.log(`\n${md}\nlogs: ${path.relative(ROOT, dir)}`);
  if (transport === "real") {
    const ledger = existsSync(LEDGER) ? (JSON.parse(readFileSync(LEDGER, "utf8")) as unknown[]) : [];
    ledger.push({ ...summary, steps: results.map(({ step, name, status, ms }) => ({ step, name, status, ms })) });
    writeFileSync(LEDGER, JSON.stringify(ledger, null, 2) + "\n");
    console.log(`recorded in ${path.relative(ROOT, LEDGER)} (the console's evaluation history)`);
  } else console.log("mock run: not recorded in the evaluation history");
  process.exitCode = overall === "FAIL" ? 1 : overall === "PENDING" ? 2 : 0;
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; });
