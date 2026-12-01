/**
 * RAG Phase 7, step 7.6 — the CI scan after verify:all: the whole run's output (every gate's log and the report) must
 * not contain the patient-data canary marker that verify-postgres-phi-logs plants. That gate never prints it, so any
 * occurrence is application output (a log line, an error message) carrying patient data.
 *
 * Usage: tsx scripts/scan-phi-canaries.ts [run directory]   (default: the latest .verify-report/runs/*-main)
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const MARK = "PHICANARY";
const RUNS = path.resolve(__dirname, "..", ".verify-report", "runs");
const dir = process.argv[2] ?? (existsSync(RUNS) ? readdirSync(RUNS).map((d) => path.join(RUNS, d)).filter((d) => statSync(d).isDirectory() && /-main$/.test(d)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] : undefined);
if (!dir || !existsSync(dir)) { console.error("FAIL — no verify:all run to scan"); process.exit(1); }
const files = readdirSync(dir).filter((f) => /\.(log|md|json)$/.test(f));
const hits = files.filter((f) => readFileSync(path.join(dir, f), "utf8").includes(MARK));
const phiGate = files.some((f) => f.startsWith("verify-postgres-phi-logs"));
console.log(`phi canary scan: ${files.length} files of ${path.basename(dir)}; the canary gate ${phiGate ? "ran" : "did NOT run"}`);
if (!phiGate) { console.error("FAIL — verify-postgres-phi-logs did not run, so nothing was planted"); process.exit(1); }
if (hits.length) { for (const f of hits) console.error(`FAIL — the patient-data canary appears in ${f}`); process.exit(1); }
console.log("PASS — no patient-data canary anywhere in the run's output");
