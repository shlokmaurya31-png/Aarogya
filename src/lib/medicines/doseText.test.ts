import { describePatientProvided } from "@/lib/documents/merge";
import { mapMedicationOrderToFhir } from "@/lib/hospital/interoperability/fhir/mappers";
import { activeMedicine } from "@/lib/rag/retrieve";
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
