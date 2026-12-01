import { describe, expect, it } from "vitest";
import { subjectCovered } from "./abstain";

/**
 * RAG Phase 6b: a body site or organ named in the question must be in the evidence (or one of its other names, or an
 * analyte of its standard panel). Questions here are new phrasings, none of them a sealed question.
 */
describe("the body-site rule", () => {
  const cxr = ["Imaging report · X-ray Chest PA view\nFindings suggest right lower zone consolidation."];
  const kft = ["Lab result · Creatinine\nCreatinine 1.42 mg/dL (reference 0.70 - 1.30), high", "Uploaded report \"Outside kidney function test\""];
  it("a chest X-ray doesn't answer an ankle, hip or shoulder X-ray", () => {
    for (const q of ["What did my ankle X-ray show?", "Hip X-ray result?", "Was the shoulder x-ray normal?"]) expect(subjectCovered(q, cxr)).toBe(false);
  });
  it("…and still answers the chest X-ray", () => {
    expect(subjectCovered("What did my chest X-ray show?", cxr)).toBe(true);
    expect(subjectCovered("What did my X-ray show?", cxr)).toBe(true);
  });
  it("kidney function tests don't answer lung, liver or pancreas questions", () => {
    for (const q of ["My lung function test results?", "Hepatic function results please", "Pancreas function test?"]) expect(subjectCovered(q, kft)).toBe(false);
  });
  it("an organ is covered by its panel's analytes (no 'kidney' needed in the line)", () => {
    expect(subjectCovered("How are my kidneys doing?", ["Lab result · Creatinine\nCreatinine 1.42 mg/dL"])).toBe(true);
    expect(subjectCovered("Is my thyroid normal?", ["Lab result · TSH\nTSH 2.1 mIU/L"])).toBe(true);
    expect(subjectCovered("Any liver problem in my tests?", ["Lab result · ALT\nALT 34 U/L"])).toBe(true);
  });
  it("RAG Phase 7 (3a): a question in an Indic script is inside the rule (a knee X-ray isn't the chest X-ray)", () => {
    expect(subjectCovered("मेरे घुटने का एक्स-रे क्या दिखाता है?", cxr)).toBe(false);
    expect(subjectCovered("मेरी छाती का एक्स-रे क्या दिखाता है?", cxr)).toBe(true);
  });
});
