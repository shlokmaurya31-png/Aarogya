import { describe, expect, it } from "vitest";
import { changeOf, labTrends, numberOf, vitalTrends, type LabRow, type VitalRow } from "./trends";

const day = (n: number) => new Date(Date.UTC(2026, 10, n));
const v = (n: number, x: Partial<VitalRow>): VitalRow => ({ recordedAt: day(n), sbp: null, dbp: null, hr: null, spo2: null, tempC: null, ...x });
const lab = (n: number, test: string, value: string, unit: string | null, numericValue: number | null = null): LabRow => ({ at: day(n), test, value, unit, numericValue });

describe("vitalTrends", () => {
  it("has a trend only for what was recorded, oldest first", () => {
    const t = vitalTrends([v(9, { hr: 74 }), v(2, { hr: 80 })]);
    expect(t.map((x) => x.name)).toEqual(["hr"]);
    expect(t[0].points.map((p) => p.value)).toEqual([80, 74]);
    expect(t[0].latest).toBe("74");
    expect(changeOf(t[0])).toBe(-6);
  });
  it("shows blood pressure whole, and leaves out half a reading", () => {
    const [bp] = vitalTrends([v(1, { sbp: 130, dbp: 84 }), v(3, { sbp: 118 })]);
    expect(bp.latest).toBe("130/84");
    expect(bp.points).toHaveLength(1);
    expect(changeOf(bp)).toBeNull();
  });
  it("is empty with nothing recorded", () => expect(vitalTrends([v(1, {})])).toEqual([]));
});

describe("labTrends", () => {
  it("never joins two units of the same test into one line", () => {
    const t = labTrends([lab(1, "Glucose", "110", "mg/dL"), lab(2, "Glucose", "6.1", "mmol/L"), lab(3, "glucose", "104", "mg/dl")]);
    expect(t.map((x) => [x.unit, x.points.map((p) => p.value)])).toEqual([["mg/dL", [110, 104]], ["mmol/L", [6.1]]]);
  });
  it("leaves out results that aren't numbers", () => {
    expect(labTrends([lab(1, "CRP", "<5", "mg/L"), lab(1, "HBsAg", "Negative", null)])).toEqual([]);
    expect(numberOf({ value: "1+", numericValue: null })).toBeNull();
    expect(numberOf({ value: "7.2", numericValue: null })).toBe(7.2);
  });
  it("puts the most recently measured test first", () =>
    expect(labTrends([lab(1, "TSH", "2", "mIU/L"), lab(5, "HbA1c", "7.2", "%")]).map((x) => x.name)).toEqual(["HbA1c", "TSH"]));
});
