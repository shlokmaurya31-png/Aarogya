import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * RAG Phase 7, step 7.4 — Scholar isolation, both ways (static half; the runtime half with canaries is
 * scripts/verify-postgres-scholar-isolation.ts).
 *
 *   1  Scholar code reads and writes only Scholar's own tables (synthetic teaching cases, attempts, competencies,
 *      achievements, the notebook, a student's verification) and the shared account table.
 *   2  Nothing Scholar imports, at any depth, is hospital, person, record or record-AI code.
 *   3  Nothing the hospital and patient AI imports, at any depth, is Scholar code.
 */
const ROOT = path.resolve(__dirname, "..", "..");
const SRC = path.join(ROOT, "src");
const rel = (f: string) => path.relative(ROOT, f).split(path.sep).join("/");

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

const SCHOLAR_DIRS = ["src/lib/student", "src/lib/caseEngine", "src/lib/scoring", "src/lib/rxlab", "src/lib/clinical", "src/app/api/student", "src/app/api/educator"];
const SCHOLAR_FILES = ["src/lib/ai/scholar.ts", "src/lib/auth/currentStudent.ts"];
const scholarFiles = [...SCHOLAR_DIRS.flatMap((d) => walk(path.join(ROOT, d))), ...SCHOLAR_FILES.map((f) => path.join(ROOT, f)).filter(existsSync)];
const isScholar = (f: string) => SCHOLAR_DIRS.some((d) => rel(f).startsWith(`${d}/`)) || SCHOLAR_FILES.includes(rel(f));

/** Hospital, person, record and record-AI code. */
const HOSPITAL_PREFIXES = ["src/lib/rag/", "src/lib/knowledge/", "src/lib/patient/", "src/lib/person/", "src/lib/hospital/", "src/lib/household/",
  "src/lib/documents/", "src/lib/sharing/", "src/lib/ai/record/", "src/lib/ai/documents/", "src/lib/ai/realData.ts", "src/lib/ai/languages.ts"];

function resolve(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}
function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const specs = [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
  return specs.map((s) => resolve(file, s)).filter((x): x is string => !!x);
}
function closure(entries: string[]): Map<string, string> {
  const seen = new Map<string, string>(); // file -> the file that imported it
  const queue: [string, string][] = entries.map((e) => [e, "(entry)"]);
  while (queue.length) {
    const [f, by] = queue.shift()!;
    if (seen.has(f)) continue;
    seen.set(f, by);
    for (const g of importsOf(f)) if (!seen.has(g)) queue.push([g, f]);
  }
  return seen;
}

const SCHOLAR_MODELS = new Set(["caseAttempt", "studentProfile", "studentCompetency", "clinicalCase", "user", "studentAchievement", "notebookEntry", "caseAction", "verificationDocument", "achievement"]);

describe("Scholar isolation (static)", () => {
  it("finds Scholar's code", () => expect(scholarFiles.length).toBeGreaterThan(10));

  it("1: Scholar code touches only Scholar's tables and the account table", () => {
    const outside = scholarFiles.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/\b(?:prisma|tx)\.([a-zA-Z]+)\./g)].map((m) => m[1]).filter((m) => !m.startsWith("$") && !SCHOLAR_MODELS.has(m)).map((m) => `${rel(f)}: ${m}`));
    expect(outside).toEqual([]);
  });

  it("2: nothing Scholar imports, at any depth, is hospital, person, record or record-AI code", () => {
    const reached = [...closure(scholarFiles).entries()].filter(([f]) => HOSPITAL_PREFIXES.some((p) => rel(f).startsWith(p))).map(([f, by]) => `${rel(f)} (imported by ${rel(by)})`);
    expect(reached).toEqual([]);
  });

  it("3: nothing the hospital and patient AI imports, at any depth, is Scholar code", () => {
    const entries = [...walk(path.join(SRC, "lib", "rag")), ...walk(path.join(SRC, "lib", "knowledge")), ...walk(path.join(SRC, "lib", "ai", "record")), ...walk(path.join(SRC, "app", "api", "ai"))];
    const reached = [...closure(entries).entries()].filter(([f]) => isScholar(f)).map(([f, by]) => `${rel(f)} (imported by ${rel(by)})`);
    expect(reached).toEqual([]);
  });
});
