import { describe, expect, it } from "vitest";
import { suppressBreakdown, suppressSeries, SUPPRESSED } from "./suppress";
import { DIMENSIONS, ageBand, deviceOf, stateFromPincode } from "./definitions";
import { dimKey, indiaDay } from "./rollup";

describe("console 2: small-number suppression", () => {
  it("1-4 shows as <5, 0 stays 0, 5 and over shown", () => {
    const r = suppressBreakdown([{ key: "a", value: 0 }, { key: "b", value: 3 }, { key: "c", value: 4 }, { key: "d", value: 12 }]);
    expect(r.cells.map((c) => c.value)).toEqual([0, SUPPRESSED, SUPPRESSED, 12]);
  });
  it("one suppressed cell with a total shown: the next-smallest goes too (no subtraction)", () => {
    const r = suppressBreakdown([{ key: "a", value: 2 }, { key: "b", value: 7 }, { key: "c", value: 30 }]);
    expect(r.cells.map((c) => c.value)).toEqual([SUPPRESSED, SUPPRESSED, 30]);
    expect(r.total).toBe(39);
  });
  it("a sum goes with its suppressed count; a total under 5 is suppressed", () => {
    const r = suppressBreakdown([{ key: "a", value: 1, sum: 250 }, { key: "b", value: 2, sum: 90 }]);
    expect(r.cells.every((c) => c.sum === SUPPRESSED)).toBe(true);
    expect(r.total).toBe(SUPPRESSED);
  });
  it("series points under 5 are <5", () => {
    expect(suppressSeries([{ t: "d1", value: 3, sum: 10 }, { t: "d2", value: 9 }])).toEqual([{ t: "d1", value: SUPPRESSED, sum: SUPPRESSED }, { t: "d2", value: 9 }]);
  });
});

describe("console 2: rollups hold no person ids", () => {
  it("no dimension is an id other than organisation and facility", () => {
    const ids = DIMENSIONS.filter((d) => /id$/i.test(d));
    expect(ids.sort()).toEqual(["facilityId", "organizationId"]);
    for (const d of DIMENSIONS) expect(d).not.toMatch(/person|patient|user|account|email|phone|name/i);
  });
  it("helpers: dimension keys are canonical; India days; age bands; pincode circles; device classes", () => {
    expect(dimKey({ b: "1", a: "2" })).toBe(dimKey({ a: "2", b: "1" }));
    const d = indiaDay(new Date("2026-12-03T20:00:00Z"));
    expect(d.date.toISOString().slice(0, 10)).toBe("2026-12-04");
    expect(ageBand(new Date("2010-01-01"), new Date("2026-12-01"))).toBe("0-17");
    expect(stateFromPincode("411001")).toBe("Maharashtra");
    expect(deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile")).toEqual({ device: "phone", os: "iOS" });
  });
});
