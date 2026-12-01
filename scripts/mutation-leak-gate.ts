/**
 * RAG Phase 7, step 7.7 — mutation checks on the leak gates. Each access filter is broken in turn, in a throwaway
 * worktree (a test-only copy of the code; the real tree is never touched), and that filter's leak gates must fail.
 * Writes the mutation score and, for each mutant, the check that caught it.
 *
 * Usage: tsx scripts/mutation-leak-gate.ts <mutation worktree>   (a git worktree of this commit with node_modules)
 *        Needs the local verify database (DATABASE_URL / DIRECT_URL = aarogya_verify).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

type Mutant = { id: string; filter: string; file: string; find: string; replace: string; gates: string[]; /** Proven to change nothing: not counted, with the proof. */ equivalent?: string };
const SEARCH = "src/lib/rag/search.ts", KNOW = "src/lib/rag/knowledgeSearch.ts", READ = "src/lib/rag/readers.ts";
const RECORD_GATES = ["verify-postgres-rag-filters", "verify-postgres-rag-leaks", "verify-postgres-proxy-leaks", "verify-postgres-person-leaks"];
export const MUTANTS: Mutant[] = [
  { id: "M1", filter: "record: the patient", file: SEARCH, find: ' AND ${t}."patientId" = ANY(${seg.facility.patientIds}::text[])', replace: "", gates: RECORD_GATES },
  { id: "M2", filter: "record: the facility", file: SEARCH, find: ' AND ${t}."facilityId" = ANY(${seg.facility.facilityIds}::text[])', replace: "", gates: RECORD_GATES },
  { id: "M3", filter: "record: the owner type (facility record)", file: SEARCH, find: '(${t}."ownerType" = \'FACILITY_PATIENT\' AND ', replace: "(", gates: RECORD_GATES,
    equivalent: "RagChunk_owner_check: only facility-record chunks carry a patient and a facility id, so the remaining patient and facility filters admit nothing else (the database refusing the contrary: verify-postgres-rag-filters F5)" },
  { id: "M4", filter: "record: the person (their own documents)", file: SEARCH, find: '(${t}."ownerType" = \'PERSON\' AND ${t}."personId" = ${seg.personId})', replace: '(${t}."ownerType" = \'PERSON\')', gates: RECORD_GATES },
  { id: "M5", filter: "record: the categories", file: SEARCH, find: 'Prisma.sql`${t}."categories" <@ ${seg.categories}::"RagCategory"[]`', replace: "Prisma.sql`true`", gates: RECORD_GATES },
  { id: "M6", filter: "record: the sensitive categories", file: SEARCH, find: ': Prisma.sql`${t}."sensitiveCategory" IS NULL`', replace: ": Prisma.sql`true`", gates: RECORD_GATES },
  { id: "M7", filter: "record: the audience (staff-only text)", file: SEARCH, find: 'Prisma.sql`${t}."audience" = ANY(${seg.audiences}::"RagAudience"[])`', replace: "Prisma.sql`true`", gates: RECORD_GATES },
  { id: "M8", filter: "record: the origin (imported, patient-provided)", file: SEARCH, find: 'Prisma.sql`${t}."origin" = ANY(${seg.origins}::"RagOrigin"[])`', replace: "Prisma.sql`true`", gates: RECORD_GATES },
  { id: "M9", filter: "record: the period (a share's or care window)", file: SEARCH, find: '  if (seg.recordedFrom) parts.push(Prisma.sql`${t}."recordedAt" >= ${seg.recordedFrom}`);\n  if (seg.recordedTo) parts.push(Prisma.sql`${t}."recordedAt" <= ${seg.recordedTo}`);', replace: "", gates: RECORD_GATES },
  { id: "M10", filter: "record: the sources (one report)", file: SEARCH, find: 'seg.sourceIds.length ? Prisma.sql`${t}."sourceId" = ANY(${seg.sourceIds}::text[])` : Prisma.sql`false`', replace: "Prisma.sql`true`", gates: RECORD_GATES },
  { id: "M11", filter: "record: the status (withdrawn text)", file: SEARCH, find: '${t}."status" = \'ACTIVE\' AND (${Prisma.join(segs, " OR ")})', replace: '(${Prisma.join(segs, " OR ")})', gates: RECORD_GATES },
  { id: "M12", filter: "knowledge: the organisation", file: KNOW, find: ' AND ${t}."organizationId" = ${s.organizationId}', replace: "", gates: ["verify-postgres-rag-filters", "verify-postgres-knowledge-access", "verify-postgres-rag-leaks"] },
  { id: "M13", filter: "knowledge: the facility", file: KNOW, find: 'AND (${t}."facilityId" IS NULL OR ${t}."facilityId" = ${s.facilityId})', replace: "AND true", gates: ["verify-postgres-rag-filters", "verify-postgres-knowledge-access", "verify-postgres-rag-leaks"] },
  { id: "M14", filter: "knowledge: the access class", file: KNOW, find: 'AND ${t}."accessClass" = ANY(${[...s.accessClasses]}::"KnowledgeAccessClass"[])', replace: "AND true", gates: ["verify-postgres-rag-filters", "verify-postgres-knowledge-access", "verify-postgres-rag-leaks"] },
  { id: "M15", filter: "knowledge: the version in force (its expiry)", file: KNOW, find: '(kv."expiresAt" IS NULL OR kv."expiresAt" > ${now})', replace: "true", gates: ["verify-postgres-rag-filters", "verify-postgres-knowledge-access", "verify-postgres-knowledge-ingest"] },
  { id: "M16", filter: "readers: the sensitive categories", file: READ, find: "  if (!blocked.length) return Prisma.sql`true`;", replace: "  return Prisma.sql`true`;", gates: ["verify-postgres-rag-filters", "verify-postgres-rag-readers", "verify-postgres-rag-leaks"] },
  { id: "M17", filter: "readers: verified records only", file: READ, find: ' && s.origins.includes("VERIFIED")', replace: "", gates: ["verify-postgres-rag-filters", "verify-postgres-rag-readers", "verify-postgres-rag-leaks"] },
];

const MAINT = "postgresql://aarogya:aarogya@localhost:5432/postgres";
const TEMPLATE = "aarogya_verify_mutation_template";
function sql(q: string) {
  const r = spawnSync("psql", ["-v", "ON_ERROR_STOP=1", "-At", MAINT, "-c", q], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`maintenance SQL failed: ${r.stderr}`);
}
/** Every gate run starts from the same freshly reset and seeded database (state never carries between runs). */
function freshDatabase() {
  sql(`DROP DATABASE IF EXISTS "aarogya_verify" WITH (FORCE)`);
  sql(`CREATE DATABASE "aarogya_verify" TEMPLATE "${TEMPLATE}"`);
}

function runGate(dir: string, gate: string): { exit: number; firstFail: string } {
  freshDatabase();
  const r = spawnSync("npx", ["tsx", `scripts/${gate}.ts`], { cwd: dir, env: process.env, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 600_000 });
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  // Caught only by a check that says so (a FAIL line), never by a crash.
  const failLine = out.match(/^FAIL — (.{0,160})/m)?.[1]?.trim() ?? "";
  return { exit: failLine ? 1 : r.status === 0 ? 0 : 2, firstFail: failLine || (r.status ? `crashed: ${out.match(/^\w*Error[^\n]*/m)?.[0]?.slice(0, 120) ?? "no FAIL line"}` : "") };
}

function main() {
  const dir = path.resolve(process.argv[2] ?? "");
  if (!process.argv[2]) throw new Error("usage: tsx scripts/mutation-leak-gate.ts <mutation worktree>");
  const out = path.resolve(__dirname, "..", ".verify-report", "mutation");
  mkdirSync(out, { recursive: true });
  // The baseline: every gate passes on the unmutated copy (otherwise a "caught" mutant means nothing).
  // The template: one reset and seed (verify:all on a single quick gate), copied once.
  // verify:all refuses when DATABASE_URL names the verify database (its guard against resetting a dev database).
  const { DATABASE_URL: _d, DIRECT_URL: _u, ...resetEnv } = process.env;
  const reset = spawnSync("npm", ["run", "verify:all", "--", "--only", "rag-models"], { cwd: dir, env: resetEnv, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (reset.status !== 0) throw new Error(`reset failed: ${(reset.stdout + reset.stderr).slice(-800)}`);
  sql(`DROP DATABASE IF EXISTS "${TEMPLATE}" WITH (FORCE)`);
  sql(`CREATE DATABASE "${TEMPLATE}" TEMPLATE "aarogya_verify"`);
  const gates = [...new Set(MUTANTS.flatMap((m) => m.gates))];
  const baseline = gates.map((g) => ({ g, ...runGate(dir, g) }));
  for (const b of baseline) console.log(`baseline ${b.g}: ${b.exit === 0 ? "pass" : `FAIL (${b.firstFail})`}`);
  if (baseline.some((b) => b.exit !== 0)) throw new Error("a leak gate fails without any mutation; fix that first");
  const rows: { m: Mutant; caught: boolean; by: string }[] = [];
  for (const m of MUTANTS) {
    if (m.equivalent) { rows.push({ m, caught: false, by: `equivalent: ${m.equivalent}` }); console.log(`${m.id} ${m.filter}: equivalent (not counted)`); continue; }
    const file = path.join(dir, m.file);
    const original = readFileSync(file, "utf8");
    if (original.split(m.find).length !== 2) throw new Error(`${m.id}: the filter text is not found exactly once in ${m.file}`);
    writeFileSync(file, original.replace(m.find, m.replace));
    let caught = false, by = "";
    try {
      for (const g of m.gates) { const r = runGate(dir, g); if (r.exit === 1) { caught = true; by = `${g}: ${r.firstFail}`; break; } if (r.exit === 2) by = `${g} ${r.firstFail}`; }
    } finally { writeFileSync(file, original); }
    rows.push({ m, caught, by });
    console.log(`${m.id} ${m.filter}: ${caught ? `caught by ${by}` : "NOT CAUGHT"}`);
  }
  const scored = rows.filter((r) => !r.m.equivalent);
  const score = scored.filter((r) => r.caught).length;
  const md = [`# Leak-gate mutation report (RAG Phase 7, step 7.7)`, "", `Mutation score: **${score}/${scored.length}** (each caught by a failing check, every gate run on a fresh database); ${rows.length - scored.length} equivalent mutant(s), proven and not counted. Baseline: ${baseline.length} gates pass unmutated.`, "",
    "| Mutant | Access filter removed | Caught | By (the first failing check) |", "|---|---|---|---|",
    ...rows.map((r) => `| ${r.m.id} | ${r.m.filter} (\`${r.m.file}\`) | ${r.m.equivalent ? "equivalent" : r.caught ? "yes" : "**no**"} | ${r.by.replace(/\|/g, "/") || "—"} |`)].join("\n");
  writeFileSync(path.join(out, "report.md"), md + "\n");
  sql(`DROP DATABASE IF EXISTS "${TEMPLATE}" WITH (FORCE)`);
  console.log(`\nMutation score ${score}/${scored.length} (${rows.length - scored.length} equivalent). Report: .verify-report/mutation/report.md`);
  process.exit(score === scored.length ? 0 : 1);
}

if (require.main === module) main();
