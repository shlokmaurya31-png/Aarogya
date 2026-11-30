import { describe, expect, it } from "vitest";
import { CLINICAL_ABBREVIATIONS, abbreviationsIn, clinicalAbbreviationTerms, panelIn } from "./clinicalAbbreviations";
import { ANALYTE_NAMES, ANALYTE_TEST_NAMES, routeQuestion } from "./router";
import { subjectCovered } from "./abstain";

/** RAG Phase 6a, 3a — the clinical abbreviation list: vocabulary only, every entry pending clinical review. */
describe("the clinical abbreviation list", () => {
  it("every entry is pending clinical review and maps to an analyte the readers know, a panel of them, or a study's words", () => {
    for (const a of CLINICAL_ABBREVIATIONS) {
      expect(a.review).toBe("pending clinical review");
      expect(a.forms.length).toBeGreaterThan(0);
      if (a.target.kind === "ANALYTE") { expect(ANALYTE_NAMES[a.target.analyte], a.target.analyte).toBeDefined(); expect(ANALYTE_TEST_NAMES[a.target.analyte], a.target.analyte).toBeDefined(); }
      if (a.target.kind === "PANEL") for (const x of a.target.analytes) expect(ANALYTE_TEST_NAMES[x], x).toBeDefined();
      if (a.target.kind === "STUDY") expect(a.target.words.length).toBeGreaterThan(0);
    }
  });

  it("covers the standard list: electrolytes, haematology, renal, liver, diabetes, thyroid, coagulation, cardiac, gases and studies", () => {
    for (const f of ["k+", "na+", "cl-", "hb", "tlc", "lft", "kft", "rft", "hba1c", "tsh", "cxr", "ecg", "ekg", "usg", "ct", "mri", "abg", "cbc", "esr", "crp", "pt/inr", "trop"]) {
      expect(CLINICAL_ABBREVIATIONS.some((a) => a.forms.includes(f)), f).toBe(true);
    }
  });

  it.each([
    ["K+ please", "Potassium"], ["latest Na+", "Sodium"], ["S. creat today", "Creatinine"], ["Trop I", "Troponin"], ["PT/INR", "INR"], ["plt count", "Platelets"], ["cl- value", "Chloride"],
  ])("%s reads the analyte %s", (q, analyte) => {
    const r = routeQuestion(q, "CHART_QA");
    expect(r.kind).toBe("PLAN");
    if (r.kind === "PLAN") { expect(r.plan.entities.analyte).toBe(analyte); expect(r.plan.readers).toContain("LAB_LATEST"); }
  });

  it.each([["KFT", ["Creatinine", "Urea", "Sodium", "Potassium"]], ["electrolytes", ["Sodium", "Potassium", "Chloride", "Bicarbonate"]], ["Is the LFT pending?", ["Bilirubin", "ALT", "AST", "ALP", "Albumin"]]])("%s reads its panel", (q, analytes) => {
    const r = routeQuestion(q, "CHART_QA");
    if (r.kind !== "PLAN") throw new Error("plan");
    expect(r.plan.entities.analyte).toBeUndefined();
    expect(r.plan.entities.panel).toEqual(analytes);
  });

  it("a named analyte wins over the panel it sits in", () => {
    const r = routeQuestion("Platelet count on the CBC", "CHART_QA");
    if (r.kind !== "PLAN") throw new Error("plan");
    expect(r.plan.entities.analyte).toBe("Platelets");
    expect(r.plan.entities.panel).toBeUndefined();
  });

  it("collisions are left out: vitamin K, Hinglish 'na', Mr., initials, 'pt' for patient, mg, Ca", () => {
    for (const q of ["vitamin K level", "BP check karo na", "Mr Sharma's note", "Dr S K Rao's plan", "pt is stable", "metformin 500 mg", "Ca breast history"]) {
      const r = routeQuestion(q, "CHART_QA");
      if (r.kind !== "PLAN") continue;
      expect([r.plan.entities.analyte, r.plan.entities.panel], q).not.toContainEqual(expect.stringMatching(/Potassium|Sodium|INR|Calcium/));
      expect(r.plan.entities.panel, q).toBeUndefined();
    }
    expect(abbreviationsIn("Mr Sharma's note")).toEqual([]);
    expect(clinicalAbbreviationTerms("vitamin K level")).toEqual([]);
  });

  it("lactate is not lactate dehydrogenase", () => {
    const a = routeQuestion("LDH level", "CHART_QA"), b = routeQuestion("lactate dehydrogenase", "CHART_QA");
    if (a.kind !== "PLAN" || b.kind !== "PLAN") throw new Error("plan");
    expect(a.plan.entities.analyte).toBe("LDH");
    expect(b.plan.entities.analyte).toBe("LDH");
  });

  it("search words: an analyte's long form, a panel's analytes, a study's record words; nothing already asked", () => {
    expect(clinicalAbbreviationTerms("K+ today")).toContain("potassium");
    expect(clinicalAbbreviationTerms("KFT")).toEqual(expect.arrayContaining(["creatinine", "urea", "sodium", "potassium"]));
    expect(clinicalAbbreviationTerms("CXR impression")).toEqual(expect.arrayContaining(["chest", "x-ray"]));
    expect(clinicalAbbreviationTerms("potassium K+")).not.toContain("potassium");
    expect(panelIn("Hb")).toBeUndefined();
  });

  it("the subject rule: a study's abbreviation is covered by its long form, a panel never stands in for a named test", () => {
    expect(subjectCovered("CXR impression", ["Imaging report · X-ray Chest PA view · Findings suggest right lower zone consolidation."])).toBe(true);
    expect(subjectCovered("Trop level", ["Troponin I 2.4 ng/mL (critical value)"])).toBe(true);
    // The platelet count is the subject; a CBC's haemoglobin is not evidence for it.
    expect(subjectCovered("Platelet count on the CBC", ["Hemoglobin 11.2 g/dL (low)"])).toBe(false);
    expect(subjectCovered("EKG report?", ["Imaging report · X-ray Chest PA view"])).toBe(false);
  });
});
