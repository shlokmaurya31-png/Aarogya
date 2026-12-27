import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { failingSteps } from "./gateFailures";

describe("the failing step named in the gate run's log", () => {
  it("is each FAIL line of the gate, and nothing that passed", () => {
    const out = "PASS — L1: address (first 429 at request 241)\nFAIL — L2: user (first 429 at 0)\r\nPASS — L3: no FAIL here\n\n3 passed, 1 failed.\n";
    expect(failingSteps(out)).toEqual(["FAIL — L2: user (first 429 at 0)"]);
  });
  it("is the error of a gate that crashed before reporting", () => {
    expect(failingSteps("PASS — a\nTypeError: x is not a function\n    at main (gate.ts:1:1)\n")).toEqual(["no step reported FAIL; last: TypeError: x is not a function"]);
  });
  it("is capped, and empty for a silent gate", () => {
    expect(failingSteps(Array.from({ length: 23 }, (_, i) => `FAIL — ${i}`).join("\n"))).toHaveLength(21);
    expect(failingSteps("")).toEqual([]);
  });
  it("is printed by verify:all for a gate that didn't pass", () => {
    expect(readFileSync(path.join(__dirname, "..", "verify-all.ts"), "utf8")).toMatch(/if \(status !== "PASS"\) for \(const step of failingSteps\(r\.output\)\) console\.log/);
  });
});
