/**
 * RAG Phase 8a — the local restore drill (docs/BACKUP_AND_RECOVERY.md §6). Proves that a dump restores into a fresh
 * database, migrates, and passes gates; and times each step.
 *
 *   1. dump       pg_dump (custom format) of aarogya_verify on localhost
 *   2. restore    into a brand-new database (aarogya_verify_drill); every public table's row count compared
 *   3. swap       the restored copy becomes aarogya_verify (the only database gates run against); the original is kept
 *                 as aarogya_verify_predrill until the drill passes, then dropped
 *   4. migrate    prisma migrate deploy (anything newer than the dump applies) and migrate status
 *   5. gates      a subset run against the restored database
 *
 * Local only: refuses anything but aarogya_verify on localhost (scripts/lib/gateGuard.ts), and needs the task's consent
 * (PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION) because it replaces aarogya_verify. Never staging, never Supabase.
 * Usage: npm run dr:drill   (report: .verify-report/dr/drill-<time>.md; the dump is deleted afterwards)
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { assertGateDatabase } from "./lib/gateGuard";

const ROOT = path.resolve(__dirname, "..");
const SOURCE = "aarogya_verify";
const FRESH = "aarogya_verify_drill";
const KEPT = "aarogya_verify_predrill";
const GATES = ["verify-postgres-enterprise-tenancy", "verify-postgres-ai-switch", "verify-postgres-consent-revocation", "verify-postgres-clinical-records-events", "verify-postgres-access-identity-events"];

function urlFor(db: string, base: URL) { const u = new URL(base.toString()); u.pathname = `/${db}`; return u.toString(); }
const fmt = (ms: number) => (ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
function sh(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env, timeout = 1_800_000) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env, encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`${path.basename(cmd)} ${args[0] ?? ""} failed (${r.status}):\n${(r.stdout + r.stderr).slice(-2000)}`);
  return r.stdout;
}
async function counts(url: string): Promise<Map<string, number>> {
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    const tables = await db.$queryRaw<{ t: string }[]>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`;
    const out = new Map<string, number>();
    for (const { t } of tables) out.set(t, Number((await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*)::bigint AS n FROM "${t.replace(/"/g, '""')}"`))[0].n));
    return out;
  } finally { await db.$disconnect(); }
}

async function main() {
  if (!process.env.PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION) throw new Error("dr:drill replaces the local aarogya_verify database: it needs the task's consent in PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION.");
  const base = new URL(process.env.DATABASE_URL ?? "postgresql://aarogya:aarogya@localhost:5432/aarogya_verify");
  const env = { ...process.env, DATABASE_URL: urlFor(SOURCE, base), DIRECT_URL: urlFor(SOURCE, base) };
  assertGateDatabase(env); // aarogya_verify on localhost, nothing else
  const admin = new PrismaClient({ datasources: { db: { url: urlFor("postgres", base) } } });
  const outDir = path.join(ROOT, ".verify-report", "dr");
  mkdirSync(outDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dumpFile = path.join(outDir, `drill-${stamp}.dump`);
  const t: Record<string, number> = {};
  const lines: string[] = [];
  const t0 = Date.now();
  try {
    // 1. dump
    let s = Date.now();
    sh("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", `--file=${dumpFile}`, urlFor(SOURCE, base)]);
    t.dump = Date.now() - s;
    const size = statSync(dumpFile).size;
    const before = await counts(urlFor(SOURCE, base));

    // 2. restore into a fresh database
    s = Date.now();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${FRESH}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${FRESH}"`);
    sh("pg_restore", ["--no-owner", "--no-privileges", "--exit-on-error", `--dbname=${urlFor(FRESH, base)}`, dumpFile]);
    t.restore = Date.now() - s;
    const after = await counts(urlFor(FRESH, base));
    const mismatched = [...before].filter(([k, v]) => after.get(k) !== v).map(([k, v]) => `${k}: ${v} → ${after.get(k) ?? "missing"}`);
    const rows = [...before.values()].reduce((a, b) => a + b, 0);
    if (mismatched.length || after.size !== before.size) throw new Error(`Restored copy differs: ${mismatched.slice(0, 10).join("; ")} (${before.size} → ${after.size} tables)`);

    // 3. swap: the restored copy becomes aarogya_verify
    s = Date.now();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${KEPT}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`ALTER DATABASE "${SOURCE}" RENAME TO "${KEPT}"`);
    await admin.$executeRawUnsafe(`ALTER DATABASE "${FRESH}" RENAME TO "${SOURCE}"`);
    t.swap = Date.now() - s;

    // 4. migrate
    s = Date.now();
    const deploy = sh(path.join(ROOT, "node_modules", ".bin", "prisma"), ["migrate", "deploy"], env);
    const status = sh(path.join(ROOT, "node_modules", ".bin", "prisma"), ["migrate", "status"], env);
    t.migrate = Date.now() - s;
    const applied = (deploy.match(/Applying migration/g) ?? []).length;

    // 5. gates
    s = Date.now();
    const gateResults: string[] = [];
    let failed = 0;
    for (const g of GATES) {
      const r = spawnSync(path.join(ROOT, "node_modules", ".bin", "tsx"), [path.join("scripts", `${g}.ts`)], { cwd: ROOT, env: { ...env, TZ: "Asia/Kolkata" }, encoding: "utf8", timeout: 600_000, maxBuffer: 64 * 1024 * 1024 });
      const tally = (r.stdout.match(/(\d+) passed, (\d+) failed/) ?? []).slice(1).join(" passed, ");
      gateResults.push(`| ${g} | ${r.status === 0 ? "PASS" : "FAIL"} | ${tally ? `${tally} failed` : "—"} |`);
      writeFileSync(path.join(outDir, `drill-${stamp}-${g}.log`), r.stdout + r.stderr);
      if (r.status !== 0) failed += 1;
    }
    t.gates = Date.now() - s;
    t.total = Date.now() - t0;
    if (!failed) await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${KEPT}" WITH (FORCE)`);

    lines.push("# Restore drill (local)", "", `- Date: ${new Date().toISOString()}`, `- Source: localhost/${SOURCE} (synthetic data only)`,
      `- Dump: ${(size / 1024 / 1024).toFixed(1)} MB, custom format; ${before.size} tables, ${rows.toLocaleString("en-IN")} rows`,
      `- Restored into a fresh database: every table's row count matches (${after.size} tables)`,
      `- Migrations after restore: ${applied} applied; status: ${/Database schema is up to date/.test(status) ? "up to date" : status.trim().split("\n").pop()}`,
      `- Result: **${failed ? `FAILED (${failed} gate(s))` : "PASSED"}**`, "",
      "| Step | Time |", "|---|---|",
      ...["dump", "restore", "swap", "migrate", "gates", "total"].map((k) => `| ${k} | ${fmt(t[k])} |`), "",
      "| Gate on the restored database | Result | Checks |", "|---|---|---|", ...gateResults, "");
    const report = path.join(outDir, `drill-${stamp}.md`);
    writeFileSync(report, lines.join("\n"));
    console.log(lines.join("\n"));
    console.log(`report: ${path.relative(ROOT, report)}`);
    if (failed) process.exitCode = 1;
  } finally {
    if (existsSync(dumpFile)) rmSync(dumpFile);
    // If the swap didn't happen, nothing replaced aarogya_verify; a half-made drill copy is removed.
    const dbs = await admin.$queryRaw<{ datname: string }[]>`SELECT datname FROM pg_database WHERE datname IN (${SOURCE}, ${FRESH}, ${KEPT})`;
    const names = new Set(dbs.map((d) => d.datname));
    if (!names.has(SOURCE) && names.has(KEPT)) await admin.$executeRawUnsafe(`ALTER DATABASE "${KEPT}" RENAME TO "${SOURCE}"`);
    if (names.has(FRESH)) await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${FRESH}" WITH (FORCE)`);
    await admin.$disconnect();
  }
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
