import { afterEach, describe, expect, it } from "vitest";
import { candidateCounts, DEFAULT_COUNTS, PHASE3_COUNTS, setCandidateCountsForTest } from "./candidates";
import { resolveKeySpec } from "@/lib/config/registry";

/** RAG Phase 3, step 3.1: the counts are configuration, with today's values as the defaults. */
describe("candidate counts", () => {
  afterEach(() => setCandidateCountsForTest(null));
  // RAG Phase 6a: the default became the specification's 30 / 30 / 20 (the better on the development split; candidates.ts).
  it("defaults to the specification's counts (30 / 30 / 20, keep 8 or 12)", async () => {
    expect(DEFAULT_COUNTS).toEqual({ vector: 30, keyword: 30, rerank: 20, keep: 8, keepContext: 12 });
    expect(await candidateCounts(null, null)).toEqual(DEFAULT_COUNTS);
  });
  it("registers every count as a bounded number with that default", () => {
    for (const [key, d] of [["ai.retrieval.vector_candidates", "30"], ["ai.retrieval.keyword_candidates", "30"], ["ai.retrieval.rerank_candidates", "20"], ["ai.retrieval.keep", "8"], ["ai.retrieval.keep_context", "12"]] as const) {
      const spec = resolveKeySpec(key);
      expect(spec?.valueType).toBe("NUMBER");
      expect(String(spec?.default)).toBe(d);
    }
  });
  it("can be set for the evaluation's comparison with the specification's 30 / 30 / 20", async () => {
    setCandidateCountsForTest(PHASE3_COUNTS);
    expect(await candidateCounts("org", "fac")).toEqual(PHASE3_COUNTS);
  });
});
