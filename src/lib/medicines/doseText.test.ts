import { describePatientProvided } from "@/lib/documents/merge";
import { mapMedicationOrderToFhir } from "@/lib/hospital/interoperability/fhir/mappers";
import { activeMedicine } from "@/lib/rag/retrieve";
import { describe, expect, it } from "vitest";
import { doseOrNotRecorded, doseWithStrength, medicineLabel, noStrength } from "./doseText";

describe("medicine strength in text", () => {
  it("prints the strength between the generic and the brand", () => {
    expect(medicineLabel({ genericName: "amlodipine", drugName: "Amlong", strength: "5 mg", dose: "1" })).toBe("amlodipine 5 mg (Amlong)");
    expect(medicineLabel({ genericName: "Metformin", drugName: "Metformin", strength: "500 mg", dose: "1" })).toBe("Metformin 500 mg");
  });
  it("never invents a strength for an order that has none", () => {
    expect(medicineLabel({ genericName: "amlodipine", drugName: "Amlong", strength: null, dose: "1" })).toBe("amlodipine, strength not recorded (Amlong)");
    expect(medicineLabel({ drugName: "Dolo 650 mg", dose: "1" })).toBe("Dolo 650 mg");
    expect(doseWithStrength({ dose: "500 mg", strength: null })).toBe("500 mg");
  });
  it("is in a medicine the patient confirmed from their own document", () => {
    expect(describePatientProvided({ kind: "MEDICATION_HISTORY", handwritten: false, value: { name: "Telmisartan", strength: "40 mg", dose: "1", frequency: "OD" } })).toContain("Telmisartan 40 mg 1 OD");
  });
  it("is in what the assistants read about a current medicine", () => {
    expect(activeMedicine({ drugName: "Amlodipine", strength: "5 mg", dose: "1" })).toBe("Active medicine: Amlodipine 5 mg, 1");
  });
  it("is in the FHIR export's dosage text", () => {
    const order = { id: "m1", patientId: "p1", encounterId: "e1", orderedByStaffId: "s1", drugName: "Amlodipine", genericName: null, strength: "5 mg", dose: "1", route: "ORAL", frequency: "OD", status: "ACTIVE", orderedAt: new Date("2026-12-05T06:30:00Z") };
    expect(mapMedicationOrderToFhir(order as Parameters<typeof mapMedicationOrderToFhir>[0]).dosageInstruction?.[0].text).toBe("5 mg, 1 ORAL OD");
  });
  it("puts the strength before the dose", () => { expect(doseWithStrength({ dose: "1", strength: "5 mg" })).toBe("5 mg, 1"); });
});

describe("a medicine whose strength was never recorded", () => {
  it("is said so when neither the strength, the dose nor the name gives one", () => {
    for (const strength of [null, undefined, "", "  "]) expect(noStrength({ drugName: "Amlodipine", strength, dose: "1" })).toBe(true);
    expect(noStrength({ drugName: "ORS", strength: null, dose: "200 ml" })).toBe(true);
    expect(doseOrNotRecorded({ drugName: "Amlodipine", strength: null, dose: "1" })).toBe("strength not recorded, 1");
  });
  it("is not said of a dose or a name that carries its strength", () => {
    for (const dose of ["500 mg", "0.5mg", "100 mcg", "10 units", "1 g", "5000 IU"]) expect(noStrength({ drugName: "Metformin", dose }), dose).toBe(false);
    expect(noStrength({ drugName: "Hydrocortisone 1% cream", dose: "thin layer" })).toBe(false);
    expect(doseOrNotRecorded({ drugName: "Metformin", dose: "500 mg" })).toBe("500 mg");
    expect(doseOrNotRecorded({ drugName: "Amlodipine", strength: "5 mg", dose: "1" })).toBe("5 mg, 1");
  });
});
