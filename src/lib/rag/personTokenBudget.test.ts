import { describe, expect, it } from "vitest";
import { DEFAULT_PERSON_DAILY_TOKEN_BUDGET, PERSON_TOKEN_BUDGET_KEY, PERSON_TOKEN_BUDGET_MESSAGES, personTokenBudgetMessage } from "./personTokenBudget";
import { resolveKeySpec } from "@/lib/config/registry";

/** RAG Phase 6a, 3b — the person's daily token budget: its setting and its message in the eleven languages. */
describe("the person's daily token budget", () => {
  it("defaults to 200,000 tokens, set by platform administrators only, per organisation", () => {
    expect(DEFAULT_PERSON_DAILY_TOKEN_BUDGET).toBe(200_000);
    const spec = resolveKeySpec(PERSON_TOKEN_BUDGET_KEY)!;
    expect(spec.platformOnly).toBe(true);
    expect(spec.scopes).toEqual(["ORGANIZATION"]);
    expect(spec.default).toBe("200000");
  });
  it("has its message in all eleven languages, with no number but the window", () => {
    for (const l of ["en", "hi", "mr", "bn", "ta", "te", "kn", "ml", "gu", "or", "ur"]) {
      expect(PERSON_TOKEN_BUDGET_MESSAGES[l], l).toBeTruthy();
      expect(PERSON_TOKEN_BUDGET_MESSAGES[l].replace(/24/g, ""), l).not.toMatch(/\d/);
    }
    expect(personTokenBudgetMessage("xx")).toBe(PERSON_TOKEN_BUDGET_MESSAGES.en);
  });
});
