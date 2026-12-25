import { describe, expect, it } from "vitest";
import { doseWithStrength, medicineLabel } from "./doseText";

describe("medicine strength in text", () => {
  it("prints the strength between the generic and the brand", () => {
    expect(medicineLabel({ genericName: "amlodipine", drugName: "Amlong", strength: "5 mg" })).toBe("amlodipine 5 mg (Amlong)");
    expect(medicineLabel({ genericName: "Metformin", drugName: "Metformin", strength: "500 mg" })).toBe("Metformin 500 mg");
  });
  it("never invents a strength for an order that has none", () => {
    expect(medicineLabel({ genericName: "amlodipine", drugName: "Amlong", strength: null })).toBe("amlodipine (Amlong)");
    expect(medicineLabel({ drugName: "Dolo 650" })).toBe("Dolo 650");
    expect(doseWithStrength({ dose: "500 mg", strength: null })).toBe("500 mg");
  });
  it("puts the strength before the dose", () => { expect(doseWithStrength({ dose: "1", strength: "5 mg" })).toBe("5 mg, 1"); });
});
