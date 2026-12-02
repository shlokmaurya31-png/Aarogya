/**
 * RAG Phase 7b (2b) — the eval fixture's fingerprint: the sha-256 of the files that decide what the synthetic record
 * holds. A sealed split records the fingerprint of the fixture it was written against (docs/RAG_INDIC_BENCHMARK.md,
 * "eval fixture sha-256:"); while it is still to be run, the fixture may not change (scripts/lib/sealedSplit.test.ts),
 * and its runner refuses a different fixture.
 *
 * Why: Phase 7's first commit (7c174e6) added a family history of breast cancer and a left knee X-ray to the shared
 * fixture after the phase4 and phase6b splits were sealed. Their "no record" answers became wrong expectations, and
 * their runs at Phase 7 reported two confidently wrong answers that were the fixture's, not the code's.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

export const FIXTURE_FILES = [
  "scripts/lib/ragEvalFixture.ts",
  "eval/rag/knowledgeDocs.ts",
  "src/lib/documents/fixtures/samples.ts",
  "src/lib/documents/fixtures/build.ts",
  "scripts/lib/knowledgeGate.ts",
  "scripts/lib/aiLanguages.ts",
] as const;

export function evalFixtureFingerprint(root = path.resolve(__dirname, "..", "..")): string {
  const h = createHash("sha256");
  for (const f of FIXTURE_FILES) h.update(`${f}\n`).update(readFileSync(path.join(root, f)));
  return h.digest("hex");
}

/** The fixture fingerprint recorded for each sealed split ("File:" line, its sha-256 line, then this one). */
export function recordedFixtureHashes(doc: string): Record<string, string> {
  return Object.fromEntries([...doc.matchAll(/File: `eval\/rag\/sealed\/(phase\d+[a-z]?)\.json`\s*\n- sealed split sha-256: `[0-9a-f]{64}`\s*\n- eval fixture sha-256: `([0-9a-f]{64})`/g)].map((m) => [m[1], m[2]]));
}
