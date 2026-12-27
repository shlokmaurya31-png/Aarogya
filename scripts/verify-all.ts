/**
 * Runs the Postgres integrity gates (scripts/verify-postgres-*.ts plus the
 * two Phase 6A inventory scripts) against a freshly reset, migrated and
 * seeded database, and writes a summary to .verify-report/latest.md.
 *
 * It uses its OWN database, never the dev one: VERIFY_DATABASE_URL (default
 * postgresql://aarogya:aarogya@localhost:5432/aarogya_verify, created by the
 * Docker init script). Every child process (the reset, the seed and each
 * gate) gets DATABASE_URL and DIRECT_URL set to it, so the dev database in
 * DATABASE_URL is never reset.
 *
 * The gates are NOT idempotent (they consume appointment slots, roster
 * windows, document versions), so the database is always reset first:
 *
 *   default        reset + migrate + seed once, then run every script in order
 *   --fresh-each   a fresh database before EACH script (isolates failures):
 *                  reset + migrate + seed once, kept as a template database
 *                  (<verify name>_template on the same local server), and
 *                  aarogya_verify re-created from it before every script
 *                  (`npm run verify:isolated`, Flagship 2c; nightly in CI)
 *   --only <pat>   run only scripts whose name contains <pat> (repeatable,
 *                  comma-separated also accepted)
 *   --timeout <s>  per-script timeout in seconds (default 300)
 *   --group <g>    main: every gate but the 50,000-row ones; scale: only those
 *                  (SCALE, below). Default: all of them. CI runs the two groups
 *                  as parallel jobs, each on its own database (Flagship 5d).
 *   --list         print the scripts that would run, in order, and stop (no reset)
 *
 * Safety: resetting wipes the verify database, so this refuses to run unless
 * VERIFY_DATABASE_URL names the database aarogya_verify on localhost /
 * 127.0.0.1 / ::1 (the gate guard, scripts/lib/gateGuard.ts, which every gate
 * also applies on start; ALLOW_REMOTE_VERIFY no longer opens it). Supabase
 * (staging) hosts are refused always. It
 * also refuses when the verify database has the same name as the dev
 * database (DATABASE_URL / DIRECT_URL), so it can never reset the dev data.
 *
 * Usage: npm run verify:all -- [--fresh-each] [--only nhcx] [--timeout 600] [--group main|scale]
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PREBUILT_ENV } from "./lib/appServer";
import { assertGateDatabase } from "./lib/gateGuard";
import { GATE_TZ, RUN_START_ENV } from "./lib/testClock";
import { resolveVerifyTarget } from "./lib/verifyTarget";
import { failingSteps } from "./lib/gateFailures";

const ROOT = path.resolve(__dirname, "..");
const SCRIPTS_DIR = path.join(ROOT, "scripts");
const REPORT_DIR = path.join(ROOT, ".verify-report");
const TSX = path.join(ROOT, "node_modules", ".bin", "tsx");
const PRISMA = path.join(ROOT, "node_modules", ".bin", "prisma");

// Roughly the order the phases were built in, so a failure in a foundation
// gate shows up before the later gates that depend on the same services.
// phase-b-final is the whole-system gate and always runs last
// (docs/PHASE_B_FINAL_INTEGRITY_GATE.md §7).
const ORDER = [
  // Every hospital list/search/lookup endpoint over HTTP, as every role: no
  // other facility's rows (builds and starts the app itself). Runs FIRST, on
  // the seed alone, and again after every other gate (AFTER_ALL): its result
  // must not depend on what ran before it (found 2026-11-17).
  "verify-postgres-test-clock",
  "verify-postgres-tenancy-sweep",
  // Phase 4 / 4.5 — diagnostics and resource scheduling
  "verify-postgres-diagnostics",
  "verify-postgres-scheduling",
  // Phase 5.5 — patient flow and billing concurrency
  "verify-postgres-bed-concurrency",
  "verify-postgres-appointment-concurrency",
  "verify-postgres-queue-concurrency",
  "verify-postgres-empi-adt-concurrency",
  "verify-postgres-billing-concurrency",
  // Phase 6.x — medication, nursing, pharmacy, inventory, procurement
  "verify-postgres-medication-concurrency",
  "verify-postgres-nursing-concurrency",
  "verify-postgres-inventory-concurrency",
  "verify-postgres-pharmacy",
  "verify-postgres-procurement-concurrency",
  "verify-postgres-inventory-procurement",
  "verify-inventory-e2e",
  "verify-inventory-security",
  // Phase B — departmental clinical modules
  "verify-postgres-emergency-department",
  "verify-postgres-icu-clinical",
  "verify-postgres-icu-concurrency",
  "verify-postgres-ot-concurrency",
  "verify-postgres-blood-bank",
  "verify-postgres-emr-documents",
  "verify-postgres-operations",
  // Phase C — interoperability (C1 first: C2–C6 build on its exchange model)
  "verify-postgres-interoperability",
  "verify-postgres-abdm-readiness",
  "verify-postgres-abdm-integration",
  "verify-postgres-trust-layer",
  "verify-postgres-nhcx",
  "verify-postgres-interoperability-control-plane",
  // Phase D — enterprise, commercial, platform
  "verify-postgres-enterprise-tenancy",
  "verify-postgres-commercial-entitlements",
  "verify-postgres-saas-billing",
  "verify-postgres-d4-billing",
  "verify-postgres-d5-commercial",
  "verify-postgres-d6-events",
  "verify-postgres-d7-workflows",
  "verify-postgres-d8-configuration",
  "verify-postgres-d9-builder",
  "verify-postgres-d10-command-center",
  "verify-postgres-d11-patient-experience",
  // Postgres cutover — dialect behaviour SQLite used to hide
  "verify-postgres-search",
  // Week 2: identity and records
  "verify-postgres-ai-assistant",
  "verify-postgres-verification-uploads",
  "verify-postgres-patient-self-registration",
  "verify-postgres-patient-documents",
  // Gate 2: one patient, one record, everywhere (HTTP; builds the app)
  "verify-postgres-one-patient",
  // Week 2 duplicate merges (docs/DATA_DICTIONARY.md §1)
  "verify-postgres-consent-revocation",
  "verify-postgres-patient-identifiers",
  "verify-postgres-generated-documents",
  "verify-postgres-location-history",
  "verify-postgres-bookability",
  "verify-postgres-walk-ins",
  // Flagship 2a: a facility's day is its own under any server zone (HTTP; builds the app)
  "verify-postgres-time-zones",
  // Flagship 3b: changing a facility's time zone (request, platform decision, bookings told)
  "verify-postgres-time-zone-change",
  // Flagship 2d: the chart and the timeline in exact pages
  "verify-postgres-pagination",
  // Flagship 3c: facts to confirm in pages
  "verify-postgres-facts-paging",
  // Flagship 2, step 5: offline nursing, phase 1 (devices, dose leases, sync)
  "verify-postgres-offline-sync",
  // Flagship 3a: the charge nurse per shift (handover mid-lease)
  "verify-postgres-charge-shifts",
  // Flagship 4a: offline vitals, I/O, tasks and PRN
  "verify-postgres-offline-phase2",
  // Flagship 4b: the charge nurse's queue and the 15-minute escalation
  "verify-postgres-offline-queue",
  // Flagship 4e: offline mode per ward, behind the clinical sign-off
  "verify-postgres-offline-switch",
  // Flagship 6: Scan and Share check-in (mock ABDM gateway)
  "verify-postgres-scan-share",
  // Flagship 2, step 6: legacy import, phase 1 (CSV patients and encounters)
  "verify-postgres-legacy-import",
  // Flagship 5: HL7 v2 ADT and ORU (synthetic messages)
  "verify-postgres-legacy-import-hl7",
  // Flagship 4b: imported results in the timeline, behind "show imported" (HTTP; builds the app)
  "verify-postgres-imported-timeline",
  "verify-postgres-schema-constraints",
  // Week 3: workflow spine
  "verify-postgres-runner",
  "verify-postgres-services-out-of-routes",
  "verify-postgres-adt-events",
  "verify-postgres-task-merge",
  "verify-postgres-problem-list",
  "verify-postgres-nursing-events",
  "verify-postgres-orders-results-medication",
  "verify-postgres-ot-blood-events",
  "verify-postgres-needs-pricing",
  "verify-postgres-late-charges",
  "verify-postgres-records-access-events",
  "verify-postgres-billing-claims-events",
  "verify-postgres-billing-consumers",
  "verify-postgres-invoice-drafting-guard",
  "verify-postgres-discharge-holds",
  "verify-postgres-supply-events",
  "verify-postgres-clinical-records-events",
  "verify-postgres-quality-ops-events",
  "verify-postgres-access-identity-events",
  "verify-postgres-route-services",
  // Week 4c: consent sharing (before the core journey and the whole-database checks below).
  "verify-postgres-record-sharing",
  "verify-postgres-access-requests",
  "verify-postgres-sensitive-categories",
  "verify-postgres-revoke-all",
  "verify-postgres-person-notifications",
  // Week 5a: the doctor network.
  "verify-postgres-doctor-verification",
  "verify-postgres-doctor-directory",
  "verify-postgres-directory-booking",
  "verify-postgres-doctor-leaks",
  "verify-postgres-doctor-self-access",
  // Week 5b: households.
  "verify-postgres-household-proxies",
  "verify-postgres-coming-of-age",
  "verify-postgres-proxy-leaks",
  "verify-postgres-guardian-consent",
  // Week 5c: patient insurance and check-in.
  "verify-postgres-insurance-cards",
  "verify-postgres-pre-arrival",
  "verify-postgres-patient-insurance-status",
  "verify-postgres-hospital-payments",
  // Flagship 5, step 5: cashless insurance, phase 1 (mock NHCX).
  "verify-postgres-cashless-claims",
  // Flagship 5, step 6c: resumable uploads.
  "verify-postgres-resumable-upload",
  // Clinic first: the clinic's flows, its route boundary (HTTP; builds the app), and messaging by opt-in.
  "verify-postgres-clinic-core",
  "verify-postgres-clinic-tenancy",
  "verify-postgres-message-links",
  // Patient experience: prescriptions, the home, reminders and ABDM pulls.
  "verify-postgres-patient-experience",
  // What the patient side is shown of a result, before and after it is verified.
  "verify-postgres-released-results",
  // Labs: orders in, the bench, release and critical alerts, home collection; the route boundary (HTTP).
  "verify-postgres-lab-core",
  "verify-postgres-lab-tenancy",
  // Clinic pilot readiness: action budgets' services, critical alerts, proxy notices, collection centres, demo, feedback.
  "verify-postgres-clinic-pilot",
  // §7: the core-journey replay test, extended at each spine step.
  "verify-postgres-core-journey",
  // Batch 4: bounded retries; runs after the tenancy sweep (checks its fixtures)
  "verify-postgres-bounded-retry",
  // Flagship 4 (3): the main app's cache keeps nothing private (sandboxed sw.js; HTTP; builds the app)
  "verify-postgres-cache-privacy",
  // Flagship 2b: one consumer registry in every entry point (HTTP; builds the app)
  "verify-postgres-consumer-registry",
  // Runs last among the gates: checks every row the earlier gates created.
  "verify-postgres-facility-consistency",
  // Runs late: its whole-database check covers every earlier gate's orders.
  "verify-postgres-order-status",
];
const LAST = "verify-postgres-phase-b-final";
// Flagship 3d: run after every other gate (the unlisted ones too, which drain
// the outbox) and just before LAST: the 50,000-row import leaves ~52,000
// bulk-lane events, and nothing after it dispatches.
// Flagship 4c: the import-lane gate builds and clears its own 50,000-row
// backlog (it leaves an empty queue), so it goes just before the scale gate.
const LATE = ["verify-postgres-import-lane", "verify-postgres-legacy-import-scale"];
// The tenancy sweep once more, over everything every other gate left behind
// (the main group only; with --fresh-each it sees a fresh database, like the first).
const AFTER_ALL = "verify-postgres-tenancy-sweep-last";
// Flagship 5d: the 50,000-row gates, run as their own CI job (--group scale) in
// parallel with the rest (--group main). Each needs only the seed, so either
// group starts from its own reset database.
const SCALE = new Set(LATE);
// Gates that need longer than --timeout (they clear a 50,000-event backlog).
const MIN_TIMEOUT_MS: Record<string, number> = { "verify-postgres-import-lane": 1_500_000 };

// verify-abdm-sandbox makes real network calls to dev.abdm.gov.in and needs
// ABDM sandbox credentials; without them it reports BLOCKED and exits 0,
// which would show up here as a misleading pass. Run it by hand when
// credentials exist.
const EXCLUDED = new Set(["verify-abdm-sandbox"]);

interface Options {
  freshEach: boolean;
  group: "all" | "main" | "scale";
  list: boolean;
  only: string[];
  timeoutMs: number;
}

interface Result {
  name: string;
  status: "PASS" | "FAIL" | "TIMEOUT";
  durationMs: number;
  tail: string[];
  exitCode: number | null;
  signal: string | null;
  peakRssBytes: number | null;
  /** True when the gate printed nothing at all (stdout and stderr empty). */
  silent: boolean;
}

/**
 * RAG Phase 5: every run keeps its own logs, never overwritten:
 * .verify-report/runs/<start>-<main|isolated>/<gate>.log (the whole stdout and
 * stderr, up to 20,000 lines each) and report.md. A gate that fails once can be
 * read afterwards, whatever ran later.
 */
const RUN_LOG_LINES = 20_000;
let runDir = "";

function parseArgs(argv: string[]): Options {
  const opts: Options = { freshEach: false, group: "all", list: false, only: [], timeoutMs: 300_000 };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--fresh-each") opts.freshEach = true;
    else if (arg === "--list") opts.list = true;
    else if (arg === "--only") opts.only.push(...(argv[++i] ?? "").split(",").filter(Boolean));
    else if (arg.startsWith("--only=")) opts.only.push(...arg.slice(7).split(",").filter(Boolean));
    else if (arg === "--group" || arg.startsWith("--group=")) {
      const g = arg === "--group" ? argv[++i] : arg.slice(8);
      if (g !== "all" && g !== "main" && g !== "scale") throw new Error("--group must be all, main or scale");
      opts.group = g;
    }
    else if (arg === "--timeout") opts.timeoutMs = Number(argv[++i]) * 1000;
    else if (arg.startsWith("--timeout=")) opts.timeoutMs = Number(arg.slice(10)) * 1000;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) throw new Error("--timeout must be a positive number of seconds");
  return opts;
}

function discover(opts: Options): string[] {
  const found = readdirSync(SCRIPTS_DIR)
    .filter((f) => /^verify-(postgres-.+|inventory-(e2e|security))\.ts$/.test(f))
    .map((f) => f.replace(/\.ts$/, ""))
    .filter((n) => !EXCLUDED.has(n));

  const unlisted = found.filter((n) => n !== LAST && n !== AFTER_ALL && !ORDER.includes(n) && !LATE.includes(n)).sort();
  for (const n of unlisted) console.warn(`note: ${n} is not in the ORDER list; running it before ${LAST}.`);
  const missing = ORDER.filter((n) => !found.includes(n));
  for (const n of missing) console.warn(`note: ${n} is listed in ORDER but no longer exists; skipping.`);

  let names = [...ORDER.filter((n) => found.includes(n)), ...unlisted, ...LATE.filter((n) => found.includes(n)), ...(found.includes(LAST) ? [LAST] : []), ...(found.includes(AFTER_ALL) ? [AFTER_ALL] : [])];
  if (opts.group !== "all") names = names.filter((n) => SCALE.has(n) === (opts.group === "scale"));
  if (opts.only.length) names = names.filter((n) => opts.only.some((p) => n.includes(p)));
  return names;
}

/** Runs a command, streaming nothing; returns exit status and captured output. */
let childEnv: NodeJS.ProcessEnv = process.env;

interface RunOutcome {
  code: number | null;
  signal: string | null;
  timedOut: boolean;
  /** stdout and stderr interleaved as they arrived. */
  output: string;
  stdout: string;
  stderr: string;
  peakRssBytes: number | null;
}

/**
 * /usr/bin/time reports the child's peak memory: `-l` on macOS (bytes), `-v` on
 * Linux (kbytes). Its report is appended to stderr; it is parsed and removed.
 */
const TIME_BIN = existsSync("/usr/bin/time") ? "/usr/bin/time" : null;
const TIME_FLAG = process.platform === "darwin" ? "-l" : "-v";

function splitTimeReport(stderr: string): { stderr: string; peakRssBytes: number | null; signal: string | null } {
  const mac = /^\s+[\d.]+ real\s+[\d.]+ user\s+[\d.]+ sys\s*$/m.exec(stderr);
  const gnu = /^\tCommand (being timed|terminated by signal)/m.exec(stderr);
  const at = [mac?.index, gnu?.index].filter((n): n is number => n !== undefined).sort((a, b) => a - b)[0];
  if (at === undefined) return { stderr, peakRssBytes: null, signal: null };
  const report = stderr.slice(at);
  const macRss = /(\d+)\s+maximum resident set size/.exec(report);
  const gnuRss = /Maximum resident set size \(kbytes\): (\d+)/.exec(report);
  const sig = /terminated by signal (\d+)/.exec(report);
  return {
    stderr: stderr.slice(0, at),
    peakRssBytes: macRss ? Number(macRss[1]) : gnuRss ? Number(gnuRss[1]) * 1024 : null,
    signal: sig ? `signal ${sig[1]}` : null,
  };
}

/** Runs a command, streaming nothing; returns its exit code, signal, output (and each stream) and peak memory. */
function run(cmd: string, args: string[], timeoutMs: number, opts: { measure?: boolean } = {}): Promise<RunOutcome> {
  return new Promise((resolve) => {
    const [bin, argv] = opts.measure && TIME_BIN ? [TIME_BIN, [TIME_FLAG, cmd, ...args]] : [cmd, args];
    // detached: the child gets its own process group, so a timeout kills
    // tsx and everything it spawned.
    const child = spawn(bin, argv, { cwd: ROOT, env: childEnv, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { output += d; stdout += d; });
    child.stderr.on("data", (d) => { output += d; stderr += d; });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, timeoutMs);
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const t = opts.measure && TIME_BIN ? splitTimeReport(stderr) : { stderr, peakRssBytes: null, signal: null };
      const timeReport = stderr.slice(t.stderr.length);
      // A child killed by a signal under /usr/bin/time shows as 128+N (or the report says so).
      const childSignal = signal ?? t.signal ?? (code !== null && code > 128 && code < 160 ? `signal ${code - 128}` : null);
      resolve({ code, signal: childSignal, timedOut, output: timeReport ? output.replace(timeReport, "") : output, stdout, stderr: t.stderr, peakRssBytes: t.peakRssBytes });
    });
  });
}

function fmtBytes(n: number | null): string {
  return n === null ? "—" : `${Math.round(n / 1024 / 1024)} MB`;
}

/** The per-gate log: exit, signal, duration, peak memory, then the last lines of stdout and stderr. */
function writeGateLog(name: string, r: RunOutcome, durationMs: number, status: Result["status"]) {
  mkdirSync(runDir, { recursive: true });
  const silent = !r.stdout.trim() && !r.stderr.trim();
  // "wx": a log is written once, never replaced.
  writeFileSync(path.join(runDir, `${name}.log`), [
    `gate:      ${name}`,
    `status:    ${status}${silent ? "  — NO OUTPUT" : ""}`,
    `exit code: ${r.code ?? "none"}`,
    `signal:    ${r.signal ?? "none"}${r.timedOut ? " (killed by the verify-all timeout)" : ""}`,
    `duration:  ${fmt(durationMs)}`,
    `peak RSS:  ${fmtBytes(r.peakRssBytes)}${TIME_BIN ? "" : " (no /usr/bin/time)"}`,
    "",
    `── stdout (last ${RUN_LOG_LINES} lines) ──`, ...lastLines(r.stdout, RUN_LOG_LINES),
    "",
    `── stderr (last ${RUN_LOG_LINES} lines) ──`, ...lastLines(r.stderr, RUN_LOG_LINES),
    "",
  ].join("\n"), { flag: "wx" });
}

async function resetDatabase() {
  const started = Date.now();
  process.stdout.write("  reset + migrate + seed ... ");
  const reset = await run(PRISMA, ["migrate", "reset", "--force", "--skip-seed"], 300_000);
  if (reset.code !== 0) {
    console.log("FAILED");
    throw new Error(`prisma migrate reset failed:\n${lastLines(reset.output, 40).join("\n")}`);
  }
  const seed = await run(TSX, ["prisma/seed.ts"], 600_000);
  if (seed.code !== 0) {
    console.log("FAILED");
    throw new Error(`Seed failed:\n${lastLines(seed.output, 40).join("\n")}`);
  }
  console.log(`done (${fmt(Date.now() - started)})`);
}

/**
 * Flagship 2c — the fresh database for --fresh-each, in about a second: after
 * the one reset + seed, the seeded database is copied into a template, and
 * before each script the verify database is dropped and re-created from it.
 * Only the verify database and its own template are touched, on the guarded
 * local server (the maintenance connection goes to its "postgres" database).
 */
let templateReady = false;
function maintenance(): { url: string; verify: string; template: string } {
  const u = new URL(childEnv.DATABASE_URL!);
  const verify = decodeURIComponent(u.pathname.replace(/^\//, ""));
  if (verify !== "aarogya_verify") throw new Error(`--fresh-each re-creates only aarogya_verify, not "${verify}".`);
  u.pathname = "/postgres";
  return { url: u.toString(), verify, template: `${verify}_template` };
}
async function maintenanceSql(statements: string[]) {
  const { PrismaClient } = await import("@prisma/client");
  const db = new PrismaClient({ datasourceUrl: maintenance().url });
  try {
    for (const st of statements) await db.$executeRawUnsafe(st);
  } finally {
    await db.$disconnect();
  }
}
async function freshFromTemplate() {
  const { verify, template } = maintenance();
  const started = Date.now();
  process.stdout.write("  fresh database from the seeded template ... ");
  if (!templateReady) {
    await maintenanceSql([`DROP DATABASE IF EXISTS "${template}" WITH (FORCE)`, `CREATE DATABASE "${template}" TEMPLATE "${verify}"`]);
    templateReady = true;
  } else {
    await maintenanceSql([`DROP DATABASE IF EXISTS "${verify}" WITH (FORCE)`, `CREATE DATABASE "${verify}" TEMPLATE "${template}"`]);
  }
  console.log(`done (${fmt(Date.now() - started)})`);
}
async function dropTemplate() {
  if (templateReady) await maintenanceSql([`DROP DATABASE IF EXISTS "${maintenance().template}" WITH (FORCE)`]);
}

function lastLines(text: string, n: number): string[] {
  return text.replace(/\s+$/, "").split("\n").slice(-n);
}

function fmt(ms: number): string {
  return ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`;
}

function report(results: Result[], opts: Options, host: string, totalMs: number, buildMs = 0): string {
  const passed = results.filter((r) => r.status === "PASS").length;
  const lines = [
    "# verify:all report",
    "",
    `- Date: ${new Date().toISOString()}`,
    `- Database: ${host} (the verify database; the dev database is never touched)`,
    `- Mode: ${opts.freshEach ? "fresh database before each script" : "one fresh database for all scripts"}`,
    opts.only.length ? `- Filter: ${opts.only.join(", ")}` : "- Filter: none",
    `- Result: **${passed}/${results.length} passed** in ${fmt(totalMs)}`,
    `- Build: ${buildMs ? `once for the run, ${fmt(buildMs)} (every server-based gate starts from it; none rebuilds)` : "none needed (no server-based gate selected)"}`,
    `- Excluded: ${[...EXCLUDED].join(", ")} (needs external ABDM sandbox credentials)`,
    "",
    `- Per-gate logs of this run, kept (exit code, signal, duration, peak memory, stdout and stderr): ${path.relative(ROOT, runDir)}/<gate>.log`,
    "",
    "| # | Script | Result | Duration | Exit | Signal | Peak RSS |",
    "|---|--------|--------|----------|------|--------|----------|",
    ...results.map((r, i) => `| ${i + 1} | ${r.name} | ${r.status === "PASS" ? "PASS" : `**${r.status}**`} | ${fmt(r.durationMs)} | ${r.exitCode ?? "—"} | ${r.signal ?? "—"} | ${fmtBytes(r.peakRssBytes)} |`),
  ];
  for (const r of results.filter((x) => x.status !== "PASS")) {
    lines.push("", `## ${r.name}: ${r.status}`, "");
    if (r.silent) lines.push(`**NO OUTPUT: the gate exited with code ${r.exitCode ?? "none"}, signal ${r.signal ?? "none"}, after ${fmt(r.durationMs)}.**`, "");
    lines.push(`Exit code ${r.exitCode ?? "none"}, signal ${r.signal ?? "none"}, peak RSS ${fmtBytes(r.peakRssBytes)}. Full log: ${path.relative(ROOT, runDir)}/${r.name}.log`, "", "Last 40 lines of output:", "", "```", ...r.tail, "```");
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  // One India day for the whole run: a gate that freezes the app's clock at mid-day uses the day the run
  // started, even when it runs after midnight (scripts/lib/testClock.ts).
  process.env[RUN_START_ENV] ??= String(Date.now());
  // Same source Prisma uses; variables already set in the shell win, so the
  // safety check and every child process see one DATABASE_URL.
  if (existsSync(path.join(ROOT, ".env"))) process.loadEnvFile(path.join(ROOT, ".env"));
  const target = resolveVerifyTarget();
  const host = `${target.host}/${target.name}`;
  // Every child (reset, seed, gates, the apps the HTTP gates start) sees only
  // the verify database. Next.js and Prisma never override a variable that
  // is already set, so .env cannot point them back at the dev database.
  // TZ: every gate and the apps it starts share one day, the India day
  // (Flagship 1a, scripts/lib/testClock.ts).
  childEnv = { ...process.env, DATABASE_URL: target.url, DIRECT_URL: target.url, TZ: GATE_TZ };
  // The hard guard (scripts/lib/gateGuard.ts): the reset and every gate run
  // only against aarogya_verify on localhost. Each gate re-checks on start.
  assertGateDatabase(childEnv);
  if (!existsSync(TSX) || !existsSync(PRISMA)) throw new Error("tsx/prisma not found in node_modules; run npm ci first.");

  const names = discover(opts);
  if (names.length === 0) throw new Error(`No scripts match --only ${opts.only.join(", ")}.`);
  if (opts.list) { console.log(names.join("\n")); return; }
  console.log(`verify:all — ${names.length} script(s) against ${host}${opts.freshEach ? ", fresh database each" : ""}${opts.group !== "all" ? `, group ${opts.group}` : ""}`);

  const started = Date.now();
  runDir = path.join(REPORT_DIR, "runs", `${new Date(started).toISOString().replace(/[:.]/g, "-")}-${opts.freshEach ? "isolated" : "main"}${opts.group !== "all" ? `-${opts.group}` : ""}`);
  mkdirSync(runDir, { recursive: true });
  console.log(`  logs: ${path.relative(ROOT, runDir)}/`);
  const results: Result[] = [];
  // RAG Phase 8a: build the app once for the run, before any gate, when any selected gate starts a server; every
  // gate's server then starts from this build (scripts/lib/appServer.ts never rebuilds under PREBUILT_ENV).
  let buildMs = 0;
  if (names.some((n) => readFileSync(path.join(ROOT, "scripts", `${n}.ts`), "utf8").includes("startServer("))) {
    const b0 = Date.now();
    console.log("  building the app once for the run (next build)…");
    const built = await run(path.join(ROOT, "node_modules", ".bin", "next"), ["build"], 1_800_000);
    buildMs = Date.now() - b0;
    if (built.code !== 0) throw new Error(`next build failed:\n${built.output.slice(-3000)}`);
    childEnv[PREBUILT_ENV] = "1";
    console.log(`  built in ${fmt(buildMs)}`);
  }
  await resetDatabase();
  for (const [i, name] of names.entries()) {
    console.log(`[${i + 1}/${names.length}] ${name}`);
    if (opts.freshEach) await freshFromTemplate();
    const t0 = Date.now();
    const r = await run(TSX, [path.join("scripts", `${name}.ts`)], Math.max(opts.timeoutMs, MIN_TIMEOUT_MS[name] ?? 0), { measure: true });
    const status = r.timedOut ? "TIMEOUT" : r.code === 0 ? "PASS" : "FAIL";
    const durationMs = Date.now() - t0;
    const silent = !r.stdout.trim() && !r.stderr.trim();
    const result: Result = {
      name, status, durationMs, tail: status === "PASS" ? [] : lastLines(r.output, 40),
      exitCode: r.code, signal: r.signal, peakRssBytes: r.peakRssBytes, silent,
    };
    results.push(result);
    writeGateLog(name, r, durationMs, status);
    console.log(`  ${status} (${fmt(durationMs)}${r.peakRssBytes !== null ? `, ${fmtBytes(r.peakRssBytes)}` : ""})`);
    if (status !== "PASS") for (const step of failingSteps(r.output)) console.log(`    ${step}`);
    if (status !== "PASS" && silent) {
      console.log(`  !!!! ${name} exited with NO OUTPUT — exit code ${r.code ?? "none"}, signal ${r.signal ?? "none"}${r.timedOut ? " (timeout)" : ""}. See ${path.relative(ROOT, runDir)}/${name}.log`);
    }
  }

  await dropTemplate();
  const md = report(results, opts, host, Date.now() - started, buildMs);
  mkdirSync(REPORT_DIR, { recursive: true });
  writeFileSync(path.join(REPORT_DIR, "latest.md"), md);
  writeFileSync(path.join(runDir, "report.md"), md, { flag: "wx" });
  if (opts.freshEach) writeFileSync(path.join(REPORT_DIR, "isolated.md"), md);
  console.log("\n" + md.split("\n## ")[0]);
  console.log(`Full report: .verify-report/latest.md`);
  process.exitCode = results.every((r) => r.status === "PASS") ? 0 : 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
