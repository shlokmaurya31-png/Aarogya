/**
 * RAG Phase 6a, decision 3a — fewer refusals by vocabulary only. A standard
 * list of clinical abbreviations for laboratory tests, panels and studies,
 * each mapped to what the record already holds: an analyte the lab readers
 * know (router.ts ANALYTE_NAMES / ANALYTE_TEST_NAMES), a panel of them, or a
 * study's words in the record ("X-ray Chest PA view", "USG abdomen").
 *
 * What this changes, and what it doesn't:
 *   - an abbreviation reaches the same reader or the same search words its
 *     long form already reached ("K+" reads potassium like "potassium");
 *   - a panel ("KFT", "electrolytes", "CBC") reads its analytes only when
 *     the question names no single analyte ("platelet count on the CBC"
 *     reads platelets, not the panel), and never counts as the subject of a
 *     question in the evidence check: a CBC's haemoglobin is not evidence
 *     about a platelet count;
 *   - no threshold, no "no record" rule (abstain.ts) and no reader's SQL
 *     changes; nothing here adds a fact or rewrites the question.
 *
 * Deliberately left out: abbreviations that collide with common words or
 * other meanings ("K" alone — vitamin K; "Na" alone — Hinglish "na"; "Ca" —
 * calcium or carcinoma; "Mg" — milligrams; "PT" — patient; "Cr" — complete
 * response; "PR" — pulse rate or per rectum; "MR" — "Mr."; "S K" — initials), and drug-class or care-process
 * shorthand (OHA, MDI, ABx, NKDA, PEP, D/C), which is not a test, panel or
 * study. ALL ENTRIES ARE PENDING CLINICAL REVIEW (local usage differs).
 */
export type AbbreviationTarget =
  | { kind: "ANALYTE"; analyte: string }
  | { kind: "PANEL"; analytes: string[] }
  | { kind: "STUDY"; words: string[] };

export interface ClinicalAbbreviation {
  /** How a question may write it, lower case; symbols kept ("k+", "pt/inr"). */
  forms: string[];
  longForm: string;
  target: AbbreviationTarget;
  review: "pending clinical review";
}

const R = "pending clinical review" as const;
const analyte = (forms: string[], longForm: string, a: string): ClinicalAbbreviation => ({ forms, longForm, target: { kind: "ANALYTE", analyte: a }, review: R });
const panel = (forms: string[], longForm: string, analytes: string[]): ClinicalAbbreviation => ({ forms, longForm, target: { kind: "PANEL", analytes }, review: R });
const study = (forms: string[], longForm: string, words: string[]): ClinicalAbbreviation => ({ forms, longForm, target: { kind: "STUDY", words }, review: R });

export const CLINICAL_ABBREVIATIONS: readonly ClinicalAbbreviation[] = [
  // Electrolytes and renal
  analyte(["k+", "serum k"], "potassium", "Potassium"),
  analyte(["na+", "serum na"], "sodium", "Sodium"),
  analyte(["cl-", "serum cl"], "chloride", "Chloride"),
  analyte(["hco3", "hco3-", "bicarb"], "bicarbonate", "Bicarbonate"),
  analyte(["creat", "s creat", "scr", "serum cr"], "creatinine", "Creatinine"),
  analyte(["bun"], "blood urea nitrogen", "Urea"),
  // Haematology
  analyte(["hb", "hgb"], "haemoglobin", "Hemoglobin"),
  analyte(["tlc", "wbc", "twbc"], "total leucocyte count", "WBC"),
  analyte(["plt", "plt count"], "platelet count", "Platelets"),
  analyte(["esr"], "erythrocyte sedimentation rate", "ESR"),
  analyte(["pt/inr", "pt inr", "inr"], "prothrombin time / international normalised ratio", "INR"),
  analyte(["aptt", "ptt"], "activated partial thromboplastin time", "APTT"),
  analyte(["d-dimer", "d dimer"], "D-dimer", "D-dimer"),
  // Diabetes and thyroid
  analyte(["hba1c", "a1c"], "glycated haemoglobin", "HbA1c"),
  analyte(["fbs", "ppbs", "rbs", "grbs", "cbg"], "blood glucose", "Glucose"),
  analyte(["tsh"], "thyroid stimulating hormone", "TSH"),
  analyte(["ft4", "free t4", "t4"], "free thyroxine", "FT4"),
  // Liver
  analyte(["sgpt", "alt"], "alanine aminotransferase", "ALT"),
  analyte(["sgot", "ast"], "aspartate aminotransferase", "AST"),
  analyte(["alp"], "alkaline phosphatase", "ALP"),
  analyte(["ggt"], "gamma-glutamyl transferase", "GGT"),
  analyte(["bili", "tsb", "s bilirubin"], "bilirubin", "Bilirubin"),
  // Inflammation, cardiac, gases
  analyte(["crp"], "C-reactive protein", "CRP"),
  analyte(["trop", "trop i", "trop t", "tni", "tnt", "hs-trop", "hs trop"], "troponin", "Troponin"),
  analyte(["ck", "cpk", "ck-mb", "ckmb"], "creatine kinase", "CK"),
  analyte(["bnp", "nt-probnp", "nt probnp"], "B-type natriuretic peptide", "BNP"),
  analyte(["ldh"], "lactate dehydrogenase", "LDH"),
  analyte(["abg", "vbg"], "arterial / venous blood gas", "Blood gas"),
  // Panels: read only when the question names no single analyte.
  panel(["kft", "rft", "kidney function test", "renal function test", "kidney function tests", "renal function tests", "rfts", "kfts"], "kidney (renal) function tests", ["Creatinine", "Urea", "Sodium", "Potassium"]),
  panel(["lft", "lfts", "liver function test", "liver function tests"], "liver function tests", ["Bilirubin", "ALT", "AST", "ALP", "Albumin"]),
  panel(["electrolytes", "lytes", "serum electrolytes", "s electrolytes"], "serum electrolytes", ["Sodium", "Potassium", "Chloride", "Bicarbonate"]),
  panel(["cbc", "fbc", "hemogram", "haemogram", "complete blood count", "full blood count"], "complete blood count", ["Hemoglobin", "WBC", "Platelets"]),
  panel(["tft", "tfts", "thyroid function test", "thyroid function tests", "thyroid profile"], "thyroid function tests", ["TSH", "FT4"]),
  panel(["coag profile", "coagulation profile", "coags"], "coagulation profile", ["INR", "APTT"]),
  // Studies: search words only (no reader reads a report's text).
  study(["cxr", "chest xr"], "chest X-ray", ["chest", "x-ray"]),
  study(["xr", "xray"], "X-ray", ["x-ray"]),
  study(["ecg", "ekg"], "electrocardiogram", ["electrocardiogram", "ecg"]),
  study(["usg", "us abdomen", "sonography", "ultrasonography"], "ultrasound", ["usg", "ultrasound"]),
  study(["ct", "cect", "ncct", "hrct"], "computed tomography", ["ct", "computed", "tomography"]),
  study(["mri"], "magnetic resonance imaging", ["mri", "magnetic", "resonance"]),
  study(["echo", "2d echo", "tte"], "echocardiogram", ["echocardiogram", "echo"]),
];

/** The router's normalisation: lower case, letters, marks, digits, "+" and "-" kept as written; the rest are spaces. */
const norm = (s: string) => ` ${s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}+\-/]+/gu, " ").replace(/\s+/g, " ").trim()} `;
/** Also with "/", "-" and "." as spaces ("PT/INR" → "pt inr", "S. creat" → "s creat"), the way the router reads the question. */
const loose = (s: string) => ` ${s.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}+]+/gu, " ").replace(/\s+/g, " ").trim()} `;

function named(question: string, form: string): boolean {
  const a = norm(question), b = loose(question);
  return a.includes(` ${form} `) || b.includes(` ${loose(form).trim()} `);
}

/** The abbreviations a question uses, in list order. */
export function abbreviationsIn(question: string): ClinicalAbbreviation[] {
  return CLINICAL_ABBREVIATIONS.filter((a) => a.forms.some((f) => named(question, f)));
}

/** Analyte → the forms that name it, for the router's ANALYTE_NAMES (in the router's own normalisation). */
export function analyteAliases(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const a of CLINICAL_ABBREVIATIONS) if (a.target.kind === "ANALYTE") (out[a.target.analyte] ??= []).push(...a.forms.map((f) => loose(f).trim()));
  return out;
}

/** The panel a question names (the first in list order), when it names one. */
export function panelIn(question: string): { name: string; analytes: string[] } | undefined {
  const p = abbreviationsIn(question).find((a) => a.target.kind === "PANEL");
  return p && p.target.kind === "PANEL" ? { name: p.longForm, analytes: [...p.target.analytes] } : undefined;
}

/**
 * Extra search words (lower case, single words) for the abbreviations a question uses: an analyte's long
 * form, a panel's analytes, a study's record words. Only words the question doesn't already have.
 */
export function clinicalAbbreviationTerms(question: string): string[] {
  const have = new Set(loose(question).trim().split(" "));
  const out = new Set<string>();
  for (const a of abbreviationsIn(question)) {
    const words = a.target.kind === "STUDY" ? a.target.words : a.target.kind === "PANEL" ? a.target.analytes.map((x) => x.toLowerCase()) : [a.longForm.toLowerCase()];
    for (const w of words) for (const x of w.split(/[\s/]+/)) if (x.length > 1 && !have.has(x)) out.add(x);
  }
  return [...out];
}
