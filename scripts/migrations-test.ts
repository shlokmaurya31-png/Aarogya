/**
 * RAG Phase 8a — migration testing (docs/BACKUP_AND_RECOVERY.md §7).
 *
 *   empty      every migration applies, in order, to an empty database; then no drift from schema.prisma
 *   releases   for each release point (the git tags, plus the last release on main): the database is built and SEEDED
 *              by that release's own code (a throwaway worktree), then today's migrations apply on top; status is up
 *              to date, there is no drift, and the seeded rows are all still there
 *   rollback   docs/MIGRATION_ROLLBACK.md, generated: per migration, whether it can be reversed and the SQL that would
 *              (CREATE TABLE / ADD COLUMN / CREATE INDEX / ADD CONSTRAINT reverse; an enum value or a data change doesn't)
 *
 * Local only: scratch databases named aarogya_migtest_* on localhost, dropped afterwards. Never the dev database,
 * aarogya_verify, staging or Supabase.
 * Usage: npm run migrations:test [-- --notes-only] [-- --release <ref> ...]
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const ROOT = path.resolve(__dirname, "..");
const MIGRATIONS = path.join(ROOT, "prisma", "migrations");
const PRISMA = path.join(ROOT, "node_modules", ".bin", "prisma");
const BASE = new URL("postgresql://aarogya:aarogya@localhost:5432/postgres");
const OUT = path.join(ROOT, ".verify-report", "migrations");
const url = (db: string) => { const u = new URL(BASE.toString()); u.pathname = `/${db}`; return u.toString(); };
const fmt = (ms: number) => (ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

function sh(cmd: string, args: string[], opts: { cwd?: string; env?: NodeJS.ProcessEnv; ok?: number[] } = {}) {
  const r = spawnSync(cmd, args, { cwd: opts.cwd ?? ROOT, env: opts.env ?? process.env, encoding: "utf8", timeout: 1_800_000, maxBuffer: 64 * 1024 * 1024 });
  if (!(opts.ok ?? [0]).includes(r.status ?? -1)) throw new Error(`${path.basename(cmd)} ${args.slice(0, 2).join(" ")} failed (${r.status}):\n${(r.stdout + r.stderr).slice(-2500)}`);
  return { out: r.stdout + r.stderr, status: r.status };
}
const dbEnv = (db: string) => ({ ...process.env, DATABASE_URL: url(db), DIRECT_URL: url(db), SHADOW_DATABASE_URL: "" });

async function withAdmin<T>(fn: (a: PrismaClient) => Promise<T>): Promise<T> {
  const a = new PrismaClient({ datasources: { db: { url: BASE.toString() } } });
  try { return await fn(a); } finally { await a.$disconnect(); }
}
async function fresh(db: string) {
  if (!/^aarogya_migtest_[a-z0-9_]+$/.test(db)) throw new Error(`Refusing database name ${db}`);
  await withAdmin(async (a) => { await a.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`); await a.$executeRawUnsafe(`CREATE DATABASE "${db}"`); });
}
async function drop(db: string) { await withAdmin((a) => a.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`)); }
async function rowCount(db: string): Promise<number> {
  const c = new PrismaClient({ datasources: { db: { url: url(db) } } });
  try {
    const t = await c.$queryRaw<{ t: string }[]>`SELECT tablename AS t FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
    let n = 0;
    for (const { t: name } of t) n += Number((await c.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*)::bigint n FROM "${name}"`))[0].n);
    return n;
  } finally { await c.$disconnect(); }
}
function drift(db: string): string {
  const r = sh(PRISMA, ["migrate", "diff", "--from-url", url(db), "--to-schema-datamodel", "prisma/schema.prisma", "--exit-code"], { env: dbEnv(db), ok: [0, 2] });
  return r.status === 0 ? "none" : `DRIFT:\n${r.out.slice(0, 1500)}`;
}

// ── rollback notes ──
function reverse(sql: string): { reversible: boolean; down: string[]; notes: string[] } {
  const down: string[] = [], notes: string[] = [];
  let reversible = true;
  // Comments and function bodies ($$ … $$) out; then statement by statement.
  const body = sql.replace(/--.*$/gm, "").replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, "$$$$");
  const statements = body.split(";").map((x) => x.trim()).filter(Boolean);
  for (const m of body.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?("[^"]+")/g)) down.push(`DROP TABLE ${m[1]}; -- loses every row in it`);
  for (const m of body.matchAll(/ALTER TABLE ("[^"]+")\s+ADD COLUMN (?:IF NOT EXISTS )?("[^"]+")/g)) down.push(`ALTER TABLE ${m[1]} DROP COLUMN ${m[2]}; -- loses that column's values`);
  for (const m of body.matchAll(/ALTER TABLE ("[^"]+") ADD CONSTRAINT ("[^"]+")/g)) down.push(`ALTER TABLE ${m[1]} DROP CONSTRAINT ${m[2]};`);
  for (const m of body.matchAll(/CREATE (?:UNIQUE )?INDEX (?:CONCURRENTLY )?(?:IF NOT EXISTS )?("[^"]+")/g)) down.push(`DROP INDEX ${m[1]};`);
  for (const m of body.matchAll(/CREATE TYPE ("[^"]+")/g)) down.push(`DROP TYPE ${m[1]};`);
  for (const m of body.matchAll(/CREATE EXTENSION (?:IF NOT EXISTS )?("?[\w-]+"?)/g)) down.push(`DROP EXTENSION ${m[1]}; -- only if nothing uses it`);
  for (const m of body.matchAll(/CREATE (?:OR REPLACE )?(FUNCTION|TRIGGER) ("?[\w.]+"?)/g)) down.push(`DROP ${m[1]} ${m[2]} …; -- restore the previous definition, if it replaced one`);
  if (/ALTER TYPE "[^"]+" ADD VALUE/.test(body)) { reversible = false; notes.push("adds an enum value: Postgres can't remove one (the type would have to be rebuilt, and no row may use the value)"); }
  if (statements.some((x) => /^(UPDATE\s|INSERT\s+INTO\s|DELETE\s+FROM\s|WITH\s[\s\S]*\b(UPDATE|INSERT|DELETE)\b)/i.test(x))) { reversible = false; notes.push("changes data: not reversible from the migration alone (restore from backup)"); }
  if (statements.some((x) => /^DROP\s+(TABLE|TYPE)\b|^ALTER\s+TABLE[\s\S]*\bDROP\s+COLUMN\b|^ALTER\s+TABLE[\s\S]*\bALTER\s+COLUMN\s+"?\w+"?\s+(SET\s+DATA\s+)?TYPE\b/i.test(x))) { reversible = false; notes.push("drops or retypes something: restore from backup"); }
  if (/ALTER COLUMN [^;]*SET NOT NULL/.test(body)) notes.push("sets NOT NULL: reverse with DROP NOT NULL");
  if (!down.length && !notes.length) notes.push("nothing recognised to reverse automatically: read the SQL");
  return { reversible: reversible && down.length > 0, down: down.reverse(), notes };
}
function writeRollbackNotes(): { total: number; reversible: number } {
  const dirs = readdirSync(MIGRATIONS).filter((d) => existsSync(path.join(MIGRATIONS, d, "migration.sql"))).sort();
  let ok = 0;
  const md = ["# Migration rollback notes", "", "Generated by `npm run migrations:test` (scripts/migrations-test.ts) from each migration's SQL. Every migration here is additive.",
    "Reversing one is a last resort, done by hand with the release rolled back first; restoring from backup (docs/BACKUP_AND_RECOVERY.md) is the normal path.",
    "\"Reversible\" means its objects can be dropped without touching older data; dropping a table or column still loses what was written to it since.", ""];
  for (const d of dirs) {
    const r = reverse(readFileSync(path.join(MIGRATIONS, d, "migration.sql"), "utf8"));
    if (r.reversible) ok += 1;
    md.push(`## ${d}`, "", `**${r.reversible ? "Reversible" : "Not reversible by SQL alone"}**${r.notes.length ? `: ${r.notes.join("; ")}` : ""}`, "");
    if (r.down.length) md.push("```sql", ...r.down, "```", "");
  }
  md.splice(5, 0, `${ok} of ${dirs.length} migrations reversible by SQL; the rest need a restore.`, "");
  writeFileSync(path.join(ROOT, "docs", "MIGRATION_ROLLBACK.md"), md.join("\n"));
  return { total: dirs.length, reversible: ok };
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const notes = writeRollbackNotes();
  console.log(`rollback notes: ${notes.reversible}/${notes.total} reversible by SQL → docs/MIGRATION_ROLLBACK.md`);
  if (process.argv.includes("--notes-only")) return;
  const lines = ["# Migration test", "", `- Date: ${new Date().toISOString()}`, `- Migrations in this branch: ${notes.total}`, "", "| Start | Built and seeded by | Applied on top | Status | Drift | Rows kept | Time |", "|---|---|---|---|---|---|---|"];
  let failed = 0;

  // Empty database.
  {
    const t = Date.now(), db = "aarogya_migtest_empty";
    await fresh(db);
    try {
      const d = sh(PRISMA, ["migrate", "deploy"], { env: dbEnv(db) });
      const st = sh(PRISMA, ["migrate", "status"], { env: dbEnv(db) });
      const dr = drift(db);
      const ok = /up to date/.test(st.out) && dr === "none";
      if (!ok) failed += 1;
      lines.push(`| empty database | — | ${(d.out.match(/Applying migration/g) ?? []).length} | ${/up to date/.test(st.out) ? "up to date" : "NOT up to date"} | ${dr === "none" ? "none" : "DRIFT"} | — | ${fmt(Date.now() - t)} |`);
      if (dr !== "none") console.error(dr);
    } finally { await drop(db); }
  }

  // Release points.
  const extra = process.argv.flatMap((a, i) => (process.argv[i - 1] === "--release" ? [a] : []));
  const tags = sh("git", ["tag", "--sort=creatordate"]).out.split("\n").map((s) => s.trim()).filter(Boolean);
  const releases = [...tags, ...(extra.length ? extra : [sh("git", ["rev-parse", "--short", "origin/main"]).out.trim()])];
  for (const ref of releases) {
    const t = Date.now(), db = `aarogya_migtest_${ref.replace(/[^a-z0-9]/gi, "_").toLowerCase()}`;
    const wt = path.join(OUT, `wt-${ref.replace(/[^a-z0-9]/gi, "_")}`);
    await fresh(db);
    try {
      if (existsSync(wt)) sh("git", ["worktree", "remove", "--force", wt], { ok: [0, 128] });
      sh("git", ["worktree", "add", "--detach", wt, ref]);
      sh("cp", ["-c", "-R", path.join(ROOT, "node_modules"), path.join(wt, "node_modules")]); // APFS clone, independent of ours
      const oldEnv: NodeJS.ProcessEnv = { ...dbEnv(db), NODE_ENV: "development" as const };
      sh(path.join(wt, "node_modules", ".bin", "prisma"), ["generate"], { cwd: wt, env: oldEnv });
      sh(path.join(wt, "node_modules", ".bin", "prisma"), ["migrate", "deploy"], { cwd: wt, env: oldEnv });
      sh(path.join(wt, "node_modules", ".bin", "tsx"), ["prisma/seed.ts"], { cwd: wt, env: oldEnv });
      const oldMigrations = readdirSync(path.join(wt, "prisma", "migrations")).filter((d) => existsSync(path.join(wt, "prisma", "migrations", d, "migration.sql"))).length;
      const seeded = await rowCount(db);
      const d = sh(PRISMA, ["migrate", "deploy"], { env: dbEnv(db) });
      const st = sh(PRISMA, ["migrate", "status"], { env: dbEnv(db) });
      const dr = drift(db);
      const kept = await rowCount(db);
      const ok = /up to date/.test(st.out) && dr === "none" && kept >= seeded;
      if (!ok) failed += 1;
      lines.push(`| ${ref} (${oldMigrations} migrations) | ${ref}'s own seed (${seeded.toLocaleString("en-IN")} rows) | ${(d.out.match(/Applying migration/g) ?? []).length} | ${/up to date/.test(st.out) ? "up to date" : "NOT up to date"} | ${dr === "none" ? "none" : "DRIFT"} | ${kept >= seeded ? "all" : `${kept}/${seeded}`} | ${fmt(Date.now() - t)} |`);
      if (dr !== "none") console.error(dr);
    } catch (err) {
      failed += 1;
      lines.push(`| ${ref} | — | — | FAILED | — | — | ${fmt(Date.now() - t)} |`);
      console.error(err instanceof Error ? err.message : err);
    } finally {
      await drop(db);
      if (existsSync(wt)) { sh("git", ["worktree", "remove", "--force", wt], { ok: [0, 128] }); rmSync(wt, { recursive: true, force: true }); }
    }
  }
  lines.push("", `Rollback notes: ${notes.reversible} of ${notes.total} reversible by SQL (docs/MIGRATION_ROLLBACK.md).`, "", `Result: **${failed ? `${failed} FAILED` : "all passed"}**`);
  writeFileSync(path.join(OUT, "report.md"), lines.join("\n"));
  console.log(lines.join("\n"));
  if (failed) process.exitCode = 1;
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
