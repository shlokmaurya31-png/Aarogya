import { describe, expect, it } from "vitest";
import { count, derived } from "./pilotMetrics";

describe("pilot metrics suppression", () => {
  it("shows 1 to 4 as <5, and 0 or 5+ as they are", () => {
    expect([0, 1, 4, 5, 12].map((n) => count(n).value)).toEqual(["0", "<5", "<5", "5", "12"]);
  });
  it("hides a figure built on fewer than five", () => {
    expect(derived(4, 0.75, (v) => `${v}`).value).toBe("<5");
    expect(derived(5, 0.8, (v) => `${Math.round(v * 100)}%`).value).toBe("80%");
    expect(derived(9, null, String).suppressed).toBe(true);
  });
});
