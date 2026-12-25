import { describe, expect, it } from "vitest";
import { isFutureIndiaDay } from "./pulls";

describe("the end of an ABDM period, by the India calendar", () => {
  it("today is allowed from midnight in India (it is still yesterday in UTC until 05:30)", () => {
    expect(isFutureIndiaDay("2026-12-26", new Date("2026-12-25T19:00:00Z"))).toBe(false); // 00:30 IST
    expect(isFutureIndiaDay("2026-12-26", new Date("2026-12-26T09:00:00Z"))).toBe(false); // 14:30 IST
  });
  it("tomorrow is not", () => {
    expect(isFutureIndiaDay("2026-12-27", new Date("2026-12-25T19:00:00Z"))).toBe(true);
    expect(isFutureIndiaDay("2026-12-27", new Date("2026-12-26T18:00:00Z"))).toBe(true); // 23:30 IST
  });
});
