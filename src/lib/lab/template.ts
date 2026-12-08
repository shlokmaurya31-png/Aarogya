/**
 * Labs — the starter catalogue a new lab copies and prices (docs/LAB_DESIGN.md §1–§2). The ranges are a starting
 * configuration, marked demo data (isDemoData) until the lab's pathologist confirms them; the report then says
 * "reference range as configured by the lab". Critical limits only where a common one exists.
 */
export interface TemplateTest {
  code: string; name: string; category: string; specimenType: string; unit?: string; priceMinor: number;
  range?: { low?: number; high?: number; criticalLow?: number; criticalHigh?: number };
}
export const LAB_TEMPLATE: TemplateTest[] = [
  { code: "HB", name: "Haemoglobin", category: "Haematology", specimenType: "Blood (EDTA)", unit: "g/dL", priceMinor: 150_00, range: { low: 12, high: 17, criticalLow: 7 } },
  { code: "PLT", name: "Platelet count", category: "Haematology", specimenType: "Blood (EDTA)", unit: "10^3/µL", priceMinor: 150_00, range: { low: 150, high: 450, criticalLow: 20 } },
  { code: "FBS", name: "Glucose, fasting", category: "Biochemistry", specimenType: "Blood (fluoride)", unit: "mg/dL", priceMinor: 100_00, range: { low: 70, high: 100, criticalLow: 40, criticalHigh: 400 } },
  { code: "HBA1C", name: "HbA1c", category: "Biochemistry", specimenType: "Blood (EDTA)", unit: "%", priceMinor: 450_00, range: { high: 5.7 } },
  { code: "CREAT", name: "Creatinine, serum", category: "Biochemistry", specimenType: "Blood (serum)", unit: "mg/dL", priceMinor: 200_00, range: { low: 0.6, high: 1.2, criticalHigh: 7 } },
  { code: "K", name: "Potassium", category: "Biochemistry", specimenType: "Blood (serum)", unit: "mmol/L", priceMinor: 200_00, range: { low: 3.5, high: 5.1, criticalLow: 2.8, criticalHigh: 6.2 } },
  { code: "NA", name: "Sodium", category: "Biochemistry", specimenType: "Blood (serum)", unit: "mmol/L", priceMinor: 200_00, range: { low: 135, high: 145, criticalLow: 120, criticalHigh: 160 } },
  { code: "TC", name: "Cholesterol, total", category: "Biochemistry", specimenType: "Blood (serum)", unit: "mg/dL", priceMinor: 250_00, range: { high: 200 } },
  { code: "TSH", name: "TSH", category: "Hormones", specimenType: "Blood (serum)", unit: "µIU/mL", priceMinor: 350_00, range: { low: 0.4, high: 4.5 } },
  { code: "VITD", name: "Vitamin D (25-OH)", category: "Hormones", specimenType: "Blood (serum)", unit: "ng/mL", priceMinor: 1200_00, range: { low: 30, high: 100 } },
];
