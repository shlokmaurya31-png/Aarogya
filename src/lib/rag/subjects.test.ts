import { describe, expect, it } from "vitest";
import { subjectCovered } from "./abstain";
import { subjectsOf } from "./subjects";

/** RAG Phase 7, decision 3a: the one general subject check. New phrasings only (none is a sealed question). */
const KNEE = "[Imaging report · X-ray Left knee AP and lateral views · 2026-09-15 · verified]\nEarly osteoarthritis of the left knee.";
const CXR = "[Imaging report · X-ray Chest PA view · 2026-10-01 · verified]\nFindings suggest right lower zone consolidation.";
const NA = "[Lab result · Serum sodium · 2026-10-01 · verified]\nSerum sodium 131 mEq/L (reference 135 - 145), low.";
const FH = "[Problem · Family history of breast cancer (mother)]\nProblem list: Family history of breast cancer (mother), ICD-10 Z80.3; active.";
const DM = "[Diagnosis · Type 2 diabetes mellitus]\nDiagnosis: Type 2 diabetes mellitus, ICD-10 E11.9; final, active.";
const PNEU = "[Diagnosis · Community acquired pneumonia]\nDiagnosis: Community acquired pneumonia, ICD-10 J18.9; final, resolved.";

describe("the general subject check", () => {
  it("laterality: the other side is never an answer, in English, hyphenated or in an Indic language", () => {
    expect(subjectCovered("Right knee findings?", [KNEE, CXR])).toBe(false);
    expect(subjectCovered("Any right-sided knee problem on imaging?", [KNEE, CXR])).toBe(false);
    expect(subjectCovered("मेरे दाएं घुटने की रिपोर्ट?", [KNEE, CXR])).toBe(false);
    expect(subjectCovered("Left knee findings?", [KNEE, CXR])).toBe(true);
    expect(subjectCovered("मेरे बाएं घुटने की रिपोर्ट?", [KNEE, CXR])).toBe(true);
    // A side with no body part: it must be in the source that answers.
    expect(subjectCovered("Consolidation in the left lower zone?", [CXR])).toBe(false);
  });
  it("body part, limb and study together in one source", () => {
    expect(subjectCovered("Left wrist X-ray?", [KNEE])).toBe(false);
    expect(subjectCovered("Knee MRI?", [KNEE])).toBe(false);
    expect(subjectCovered("Abdominal X-ray?", [KNEE, CXR, "[Pending order · USG abdomen]\nUSG abdomen ordered, no report yet."])).toBe(false);
  });
  it("a specimen other than blood names a different test", () => {
    expect(subjectCovered("Urine sodium?", [NA])).toBe(false);
    expect(subjectCovered("Serum sodium?", [NA])).toBe(true);
  });
  it("a condition's modifier must match", () => {
    expect(subjectCovered("Is type 1 diabetes documented?", [DM])).toBe(false);
    expect(subjectCovered("Is type 2 diabetes documented?", [DM])).toBe(true);
    expect(subjectCovered("Hospital-acquired pneumonia?", [PNEU])).toBe(false);
  });
  it("a family history answers only a family question, and a family-history question only a family source", () => {
    expect(subjectCovered("Has she had breast cancer?", [FH])).toBe(false);
    expect(subjectCovered("Any family history of breast cancer?", [FH])).toBe(true);
    expect(subjectCovered("Is there a family history of diabetes?", [DM, FH])).toBe(false);
  });
  it("RAG Phase 7b (2b): self versus family, either way round, with no family source at all", () => {
    const OWN_CA = "[Problem]\nCarcinoma breast, left, on follow-up";
    // A family-history question: only a family source answers, whatever cancer is on her own list.
    expect(subjectCovered("Any family history of cancer?", [OWN_CA])).toBe(false);
    expect(subjectCovered("Any family history of cancer?", [DM])).toBe(false);
    expect(subjectCovered("Does cancer run in the family?", [OWN_CA, DM])).toBe(false);
    expect(subjectCovered("Any family history of cancer?", [FH])).toBe(true);
    // A question about her: never a family history.
    expect(subjectCovered("Any history of cancer?", [FH])).toBe(false);
    expect(subjectCovered("Does she have cancer?", [FH])).toBe(false);
    expect(subjectCovered("Any personal history of malignancy?", [FH])).toBe(false);
    expect(subjectCovered("Has she had breast cancer?", [OWN_CA])).toBe(true);
    // Another family member's condition: still a family history.
    expect(subjectCovered("Family history of heart disease?", [FH])).toBe(false);
    expect(subjectCovered("पारिवारिक इतिहास में कैंसर?", [OWN_CA])).toBe(false);
  });
  it("RAG Phase 7b (2c): zones, lobes and positions are subjects, together with their side", () => {
    const CXR = "[Imaging · X-ray · Chest PA view]\nHomogeneous opacity in the right lower zone. Findings suggest right lower zone consolidation.";
    const KNEE = "[Imaging · X-ray · Left knee AP and lateral views]\nMild medial joint space narrowing in the left knee. Early osteoarthritis of the left knee.";
    expect(subjectCovered("Any consolidation in the left lower zone?", [CXR, KNEE])).toBe(false);
    expect(subjectCovered("Any consolidation in the right upper zone?", [CXR])).toBe(false);
    expect(subjectCovered("Anything in the right middle zone?", [CXR])).toBe(false);
    expect(subjectCovered("Any upper zone opacity?", [CXR])).toBe(false);
    expect(subjectCovered("Left lower lobe pneumonia?", [CXR, KNEE])).toBe(false);
    expect(subjectCovered("Any bilateral consolidation?", [CXR])).toBe(false);
    expect(subjectCovered("Any opacity in the left lung?", [CXR, KNEE])).toBe(false);
    expect(subjectCovered("Distal right femur?", [KNEE])).toBe(false);
    // The record's own side and zone, and the abbreviations, answer.
    expect(subjectCovered("Any consolidation in the right lower zone?", [CXR])).toBe(true);
    expect(subjectCovered("Any RLZ consolidation?", [CXR])).toBe(true);
    expect(subjectCovered("Any consolidation in the right lung?", [CXR])).toBe(true);
    expect(subjectCovered("Any lower zone consolidation?", [CXR])).toBe(true);
    expect(subjectCovered("Medial joint space of the left knee?", [KNEE])).toBe(true);
    expect(subjectsOf("Any consolidation in the left lower zone?").subjects.map((x) => `${x.kind}:${x.id}`)).toEqual(expect.arrayContaining(["LATERALITY:LEFT", "ZONE:LOWER_ZONE"]));
  });
  it("an inactive source never answers a question about now", () => {
    expect(subjectCovered("Is pneumonia active now?", [PNEU])).toBe(false);
    expect(subjectCovered("Was pneumonia ever diagnosed?", [PNEU])).toBe(true);
  });
  it("an organ is covered by its panel's analytes, and a concept by its standard abbreviation", () => {
    expect(subjectCovered("How are my kidneys?", ["[Lab result · Creatinine]\nCreatinine 1.42 mg/dL"])).toBe(true);
    expect(subjectCovered("Latest blood pressure", ["[Vitals]\nBP 150/94 mmHg, HR 112"])).toBe(true);
  });
  it("types the subjects of a question in every language", () => {
    expect(new Set(subjectsOf("என் வலது முழங்கால் எக்ஸ்ரே?").subjects.map((s) => s.kind))).toEqual(new Set(["BODY", "LATERALITY", "STUDY", "TEST"]));
    expect(subjectsOf("Is she allergic to aspirin?").subjects.some((s) => s.kind === "MEDICINE")).toBe(true);
    expect(subjectsOf("Is there a family history of diabetes?").familyHistory).toBe(true);
  });
});
