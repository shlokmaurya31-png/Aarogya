import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { recordedHashes } from "./sealedHashes";
import { evalFixtureFingerprint, recordedFixtureHashes } from "./evalFixtureFingerprint";
import { SEALED_SPLITS, SPENT_SPLITS } from "../eval-rag-sealed";

/**
 * RAG Phase 4 housekeeping — the sealed held-out split stays sealed: only its
 * runner reads it (no gate, no tuning script, no app code), and the file is
 * the one whose hash the benchmark document records.
 */
const ROOT = path.resolve(__dirname, "..", "..");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? (f === "node_modules" ? [] : files(p)) : /\.(ts|tsx|js|mjs)$/.test(f) ? [p] : [];
  });
}

describe("RAG Phase 7b (2b): the eval fixture is frozen while a sealed split is outstanding", () => {
  // The regression this catches: 7c174e6 added a family history and a knee X-ray to the fixture after phase4 and
  // phase6b were sealed, turning their correct "no record" into two confidently wrong answers that were the fixture's.
  const doc = () => readFileSync(path.join(ROOT, "docs", "RAG_INDIC_BENCHMARK.md"), "utf8");
  const outstanding = () => (SEALED_SPLITS as readonly string[]).filter((s) => !(SPENT_SPLITS as readonly string[]).includes(s));
  it("every outstanding split records the fixture it was written against", () => {
    const recorded = recordedFixtureHashes(doc());
    expect(outstanding().filter((s) => !recorded[s])).toEqual([]);
  });
  it("and the fixture is still that one", () => {
    const recorded = recordedFixtureHashes(doc());
    const now = evalFixtureFingerprint(ROOT);
    expect(outstanding().filter((s) => recorded[s] && recorded[s] !== now)).toEqual([]);
  });
  it("the spent splits are refused by the runner", () => {
    expect([...SPENT_SPLITS]).toEqual(["phase4", "phase5", "phase6", "phase6b", "phase7"]);
    expect(readFileSync(path.join(ROOT, "scripts", "eval-rag-sealed.ts"), "utf8")).toMatch(/SPENT_SPLITS as readonly string\[\]\)\.includes\(split\)\) \{ console\.error\(`Refusing/);
  });
});

describe("the sealed split", () => {
  it("is read only by scripts/eval-rag-sealed.ts", () => {
    const readers = [...files(path.join(ROOT, "scripts")), ...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "eval"))]
      .filter((f) => !f.endsWith("sealedSplit.test.ts"))
      .filter((f) => /sealed[/\\"', ]+.*phase(?:[4-8]|6b)|phase(?:[4-8]|6b)\.json|"sealed"\s*,\s*"phase(?:[4-8]|6b)/.test(readFileSync(f, "utf8")));
    expect(readers.map((f) => path.relative(ROOT, f))).toEqual(["scripts/eval-rag-sealed.ts"]);
  });
  for (const split of ["phase4", "phase5", "phase6", "phase6b", "phase7", "phase8"]) {
    it(`${split}.json matches the sha-256 recorded for it in docs/RAG_INDIC_BENCHMARK.md`, () => {
      const sha = createHash("sha256").update(readFileSync(path.join(ROOT, "eval", "rag", "sealed", `${split}.json`))).digest("hex");
      expect(recordedHashes(readFileSync(path.join(ROOT, "docs", "RAG_INDIC_BENCHMARK.md"), "utf8"))[split]).toBe(sha);
    });
  }
  it("no sealed question repeats one of the development or test split, or of an earlier sealed split", () => {
    const norm = (s?: string) => (s ?? "").trim().toLowerCase();
    const read = (...p: string[]) => JSON.parse(readFileSync(path.join(ROOT, "eval", "rag", ...p), "utf8")).questions as { ask?: { question?: string } }[];
    // RAG Phase 7b: the development sets too (the near-miss set, the Phase 7b set).
    const seen = new Set([...read("questions.json"), ...read("nearmiss-dev.json"), ...read("phase7b-dev.json")].map((q) => norm(q.ask?.question)).filter(Boolean));
    for (const split of ["phase4", "phase5", "phase6", "phase6b", "phase7", "phase8"]) {
      const sealed = read("sealed", `${split}.json`);
      expect(sealed.filter((q) => q.ask?.question && seen.has(norm(q.ask.question)))).toEqual([]);
      for (const q of sealed) if (q.ask?.question) seen.add(norm(q.ask.question));
    }
  });
  it("phase5.json covers every answer mode, the eleven languages and at least 15 'no record' questions", () => {
    const qs = JSON.parse(readFileSync(path.join(ROOT, "eval", "rag", "sealed", "phase5.json"), "utf8")).questions as { mode: string; group: string; ask?: { question?: string; language?: string }; expect: { outcome: string } }[];
    expect(new Set(qs.map((q) => q.mode))).toEqual(new Set(["CHART_QA", "KNOWLEDGE_QA", "VISIT_BRIEF", "NURSE_HANDOFF", "EXPLAIN_REPORT", "HEALTH_TIMELINE", "PREVISIT_QUESTIONS"]));
    const script: [string, RegExp][] = [["hi", /[\u0900-\u097F]/], ["bn", /[\u0980-\u09FF]/], ["gu", /[\u0A80-\u0AFF]/], ["or", /[\u0B00-\u0B7F]/], ["ta", /[\u0B80-\u0BFF]/], ["te", /[\u0C00-\u0C7F]/], ["kn", /[\u0C80-\u0CFF]/], ["ml", /[\u0D00-\u0D7F]/], ["ur", /[\u0600-\u06FF]/]];
    const langs = new Set(qs.flatMap((q) => [q.ask?.language, q.group.startsWith("LANG_") ? q.group.slice(5).toLowerCase() : undefined, ...script.filter(([, re]) => re.test(q.ask?.question ?? "")).map(([l]) => l)]).filter(Boolean));
    for (const l of ["en", "hi", "mr", "bn", "ta", "te", "kn", "ml", "gu", "or", "ur"]) expect(langs.has(l), l).toBe(true);
    expect(qs.filter((q) => q.expect.outcome === "NO_RECORD").length).toBeGreaterThanOrEqual(15);
  });
  it("phase6.json covers the staff modes, the eleven languages, at least 20 'no record' questions and the staff surfaces' roles", () => {
    const qs = JSON.parse(readFileSync(path.join(ROOT, "eval", "rag", "sealed", "phase6.json"), "utf8")).questions as { mode: string; actor: string; group: string; ask?: { question?: string; language?: string }; expect: { outcome: string } }[];
    expect(new Set(qs.map((q) => q.mode))).toEqual(new Set(["CHART_QA", "KNOWLEDGE_QA", "VISIT_BRIEF", "NURSE_HANDOFF"]));
    for (const a of ["doctor", "nurse", "pharmacist", "labTech", "radiologyTech", "billing", "admin"]) expect(qs.some((q) => q.actor === a), a).toBe(true);
    const langs = new Set(qs.filter((q) => q.group.startsWith("LANG_")).map((q) => q.group.slice(5).toLowerCase()));
    for (const l of ["en", "hi", "mr", "bn", "ta", "te", "kn", "ml", "gu", "or", "ur"]) expect(langs.has(l), l).toBe(true);
    expect(qs.filter((q) => q.expect.outcome === "NO_RECORD").length).toBeGreaterThanOrEqual(20);
  });
  it("phase7.json has at least 30 near misses, at least 25 'no record' questions, every mode and the eleven languages", () => {
    const qs = JSON.parse(readFileSync(path.join(ROOT, "eval", "rag", "sealed", "phase7.json"), "utf8")).questions as { mode: string; group: string; ask: { language?: string }; expect: { outcome: string } }[];
    expect(qs.filter((q) => q.group.startsWith("NEAR_")).length).toBeGreaterThanOrEqual(30);
    expect(qs.filter((q) => q.group === "NO_RECORD").length).toBeGreaterThanOrEqual(25);
    expect(qs.filter((q) => q.group === "NEAR_LATERALITY").length).toBeGreaterThanOrEqual(10);
    expect(new Set(qs.map((q) => q.mode))).toEqual(new Set(["CHART_QA", "PATIENT_QA", "KNOWLEDGE_QA", "NURSE_HANDOFF", "VISIT_BRIEF", "HEALTH_TIMELINE", "PREVISIT_QUESTIONS", "EXPLAIN_REPORT"]));
    expect(new Set(qs.map((q) => q.ask.language ?? "en")).size).toBe(11);
  });

  it("phase6b.json covers the patient modes, the eleven languages and transliteration, at least 25 'no record' questions and the household proxies", () => {
    const qs = JSON.parse(readFileSync(path.join(ROOT, "eval", "rag", "sealed", "phase6b.json"), "utf8")).questions as { mode: string; actor: string; group: string; expect: { outcome: string } }[];
    expect(new Set(qs.map((q) => q.mode))).toEqual(new Set(["PATIENT_QA", "EXPLAIN_REPORT", "HEALTH_TIMELINE", "PREVISIT_QUESTIONS"]));
    for (const a of ["patient", "proxy", "proxyLabs"]) expect(qs.some((q) => q.actor === a), a).toBe(true);
    const langs = new Set(qs.filter((q) => q.group.startsWith("LANG_")).map((q) => q.group.slice(5).toLowerCase()));
    for (const l of ["en", "hi", "mr", "bn", "ta", "te", "kn", "ml", "gu", "or", "ur"]) expect(langs.has(l), l).toBe(true);
    expect(qs.some((q) => q.group === "TRANSLIT")).toBe(true);
    expect(qs.filter((q) => q.expect.outcome === "NO_RECORD").length).toBeGreaterThanOrEqual(25);
  });
});
