import { contentWords } from "@/lib/ai/record/mock";
import { ABBREVIATIONS } from "./abbreviations";
import { conceptsIn } from "./lexicon";
import { MEDICINE_VARIANTS, canonicalMedicine } from "./medicineNames";
import { stem } from "./stem";
import { classesIn } from "./medicineClasses";
import { synonymForms } from "./synonyms";
import { abbreviationsIn } from "./clinicalAbbreviations";

/**
 * RAG Phase 5, step 3b — "no record" before a wrong answer
 * (docs/RAG_IMPLEMENTATION_PLAN.md §7). The sealed split of Phase 4 found
 * three questions answered that should have been "no record": "HIV status?",
 * "Last ECG findings?" and "How many oxygen cylinders are in stock?". The
 * first two passed the score threshold on their generic words alone
 * ("status", "findings": a diagnosis's status line, an X-ray's findings); no
 * source said anything about HIV or an ECG. The third is a supply question
 * the router sent to the oxygen-saturation reader (router.ts, SUPPLY).
 *
 * The rule here: an English question's subject must be in its evidence. Its
 * salient words (content words that aren't generic: "status", "result",
 * "findings", "level") are the subject; at least one of them, or one of its
 * other names (abbreviations, medicine variants, the lexicon's concept names
 * in every script, the synonyms and the medicine classes), must appear in the
 * sources retrieval chose, or the answer is "no record" without asking the
 * model. A question whose readers answered it has its evidence already; a
 * question in an Indic script, and a question whose best evidence is in an
 * Indic script (a transliterated or cross-script question over an Indic
 * document, matched by skeletons and trigrams, which an exact word check
 * can't follow), keep the threshold rule alone (recorded as a decision).
 */
const GENERIC = new Set([
  "status", "finding", "findings", "result", "results", "resulted", "value", "values", "level", "levels", "report", "reports", "reported",
  "history", "test", "tests", "tested", "done", "show", "shows", "showed", "shown", "give", "given", "giving", "please", "record", "records",
  "recorded", "chart", "charted", "how", "many", "much", "often", "date", "dates", "time", "times", "reading", "readings", "number", "numbers",
  "check", "checked", "prescribed", "prescription", "taking", "take", "takes", "taken", "she", "he", "him", "patient", "patients", "there",
  "been", "also", "still", "now", "today", "ever", "who", "why", "where", "should", "can", "could", "would", "will", "be", "being", "it",
  "its", "they", "them", "we", "us", "you", "your", "our", "from", "at", "by", "as", "not", "no", "yes", "if", "than", "then", "so", "more",
  "less", "every", "each", "per", "up", "out", "into", "over", "under", "after", "before", "since", "during", "until", "while", "new", "old",
  "previous", "prior", "first", "next", "again", "back", "here", "result's", "values'", "anything", "something", "information", "info",
  "details", "detail", "summary", "note", "notes", "please", "kindly", "tell", "know", "see", "look", "find", "get", "need", "needs", "used",
  "use", "using", "uses", "right", "currently", "presently", "ordered", "order", "orders", "plan", "planned", "pending", "awaited", "awaiting",
  "outstanding", "yet", "all", "some", "other", "others", "same", "type", "kind", "range", "normal", "abnormal", "high", "low", "raised",
  "elevated", "positive", "negative", "trend", "changed", "change", "since", "ago", "days", "day", "week", "weeks", "month", "months", "year",
  "years", "hours", "hour", "minutes", "morning", "evening", "night", "shift", "ward", "bed", "hospital", "doctor", "nurse", "team", "care",
  // RAG Phase 6a (a tightening): a specimen word names no test. "Serum calcium" with no calcium in the record was answered
  // with the serum sodium, because "serum" was in the evidence; found by the phase 6 sealed split (S6-X14) and confirmed
  // on main before Phase 6a with other absent tests ("serum magnesium", "serum ferritin"). The test's own name must be there.
  "serum", "plasma", "blood", "urine", "urinary", "sample", "specimen",
]);
const LATIN_WORD = /^[a-z][a-z0-9'-]*$/;
/** Letters of the Indic scripts the app supports (Devanagari to Malayalam) and Urdu's Arabic script. */
const INDIC = /[\u0900-\u0D7F\u0600-\u06FF]/u;

/** The salient words of a question: Latin content words that name a subject (not generic, not a number). */
export function salientTerms(question: string): string[] {
  return [...new Set(contentWords(question).filter((w) => LATIN_WORD.test(w) && !GENERIC.has(w) && w.length > 1))];
}

/** Extra names for a salient word, from the other modules (medicine classes, synonyms), registered at load. */
const extraExpanders: ((word: string, question: string) => string[])[] = [];
export function registerSubjectExpander(f: (word: string, question: string) => string[]) { extraExpanders.push(f); }

/** A salient word's other names: abbreviations both ways, medicine variants, the lexicon concept's names, then the registered expanders. */
export function subjectForms(word: string, question: string): string[] {
  const out = new Set<string>([word]);
  for (const l of ABBREVIATIONS[word] ?? []) out.add(l);
  for (const [short, longs] of Object.entries(ABBREVIATIONS)) if (longs.some((l) => l === word || l.split(/[\s-]+/).includes(word))) out.add(short);
  const inn = canonicalMedicine(word);
  if (inn) { out.add(inn); for (const v of MEDICINE_VARIANTS[inn] ?? []) out.add(v); }
  for (const c of conceptsIn(word, { romanized: false })) for (const names of Object.values(c.names)) for (const n of names!) out.add(n.toLowerCase().normalize("NFC"));
  for (const f of extraExpanders) for (const x of f(word, question)) out.add(x.toLowerCase().normalize("NFC"));
  return [...out];
}

// RAG Phase 5, step 3c: a class word's members ("statin" is covered by atorvastatin in the sources).
registerSubjectExpander((word, question) => classesIn(question).filter((c) => Object.values(c.names).some((ns) => ns.some((n) => n.toLowerCase().split(/[\s-]+/).includes(word)))).flatMap((c) => c.members));

// RAG Phase 5, step 3d: a synonym's record word ("panic" is covered by "critical").
registerSubjectExpander(synonymForms);

// RAG Phase 6a, 3a: an analyte's or a study's abbreviation is covered by its long form ("trop" by "troponin", "cxr" by
// "chest x-ray"). Never a panel's analytes: a CBC's haemoglobin is not evidence about a platelet count.
registerSubjectExpander((word, question) => abbreviationsIn(question).filter((a) => a.target.kind !== "PANEL" && a.forms.some((f) => f.split(/[\s/+-]+/).includes(word))).flatMap((a) => (a.target.kind === "STUDY" ? [a.longForm.toLowerCase(), ...a.target.words] : [a.longForm.toLowerCase()])));

/**
 * RAG Phase 6b: body sites and organs, each with the words that cover it in the evidence (its other names and, for an
 * organ with a standard panel, the panel's analytes). Pending clinical review.
 */
const SITE_LIST: [string[], string[]][] = [
  [["knee", "knees"], ["knee", "knees"]], [["ankle", "ankles"], ["ankle", "ankles"]], [["hip", "hips"], ["hip", "hips"]],
  [["shoulder", "shoulders"], ["shoulder", "shoulders"]], [["elbow", "elbows"], ["elbow", "elbows"]], [["wrist", "wrists"], ["wrist", "wrists"]],
  [["foot", "feet"], ["foot", "feet"]], [["spine", "spinal", "lumbar"], ["spine", "spinal", "lumbar", "lumbosacral"]],
  [["skull", "brain", "cranial"], ["skull", "brain", "cranial", "head"]], [["pelvis", "pelvic"], ["pelvis", "pelvic"]],
  [["abdomen", "abdominal"], ["abdomen", "abdominal", "usg"]], [["chest", "thorax", "thoracic"], ["chest", "thorax", "thoracic", "cxr"]],
  [["liver", "hepatic"], ["liver", "hepatic", "lft", "lfts", "bilirubin", "alt", "ast", "alp", "sgot", "sgpt", "albumin"]],
  [["kidney", "kidneys", "renal"], ["kidney", "kidneys", "renal", "kft", "rft", "creatinine", "urea", "egfr"]],
  [["lung", "lungs", "pulmonary"], ["lung", "lungs", "pulmonary", "spirometry", "pft", "fev1"]],
  [["heart", "cardiac"], ["heart", "cardiac", "troponin", "ecg", "ekg", "electrocardiogram", "echocardiogram", "echo"]],
  [["thyroid"], ["thyroid", "tsh", "ft4", "t3", "t4", "tft"]], [["pancreas", "pancreatic"], ["pancreas", "pancreatic", "amylase", "lipase"]],
  [["gallbladder"], ["gallbladder", "biliary"]], [["spleen", "splenic"], ["spleen", "splenic"]], [["bladder"], ["bladder", "urinary"]],
  [["prostate"], ["prostate", "psa"]], [["breast", "breasts"], ["breast", "breasts", "mammogram", "mammography"]],
  [["eye", "eyes", "retina", "retinal"], ["eye", "eyes", "retina", "retinal", "ocular", "ophthalmic", "vision"]], [["ear", "ears"], ["ear", "ears", "audiometry"]],
];
const SITE_FORMS: Record<string, string[]> = Object.fromEntries(SITE_LIST.flatMap(([names, forms]) => names.map((n) => [n, forms])));

const fold = (w: string) => stem(w.replace(/ae/g, "e").replace(/oe/g, "e"));

/**
 * Whether the evidence mentions the question's subject. Null when the rule
 * doesn't apply (no salient Latin word: an Indic-script question, or one made
 * only of generic words; or the best evidence in an Indic script). `evidence`
 * is in rank order, best first; otherwise true when some salient word or one of its
 * forms is in the evidence (a Latin form by its words' stems, anything else
 * as written).
 */
export function subjectCovered(question: string, evidence: readonly string[]): boolean | null {
  const salient = salientTerms(question);
  if (!salient.length) return null;
  // Ranked best first: when the best evidence is in an Indic script, the question reached it across scripts.
  if (evidence.length && INDIC.test(evidence[0])) return null;
  const text = ` ${evidence.join("\n").toLowerCase().normalize("NFC").replace(/\s+/g, " ")} `;
  const stems = new Set(contentWords(text).map(fold));
  // RAG Phase 6b: a body site or organ the question names is part of its subject, whichever other word matched:
  // a knee X-ray is not answered by a chest X-ray, liver function tests not by kidney function tests (found on the
  // phase 6b sealed split; the same answers came from chart Q&A before Phase 6b). The site, one of its other names,
  // or an analyte of its standard panel must be in the evidence.
  const sites = salient.filter((w) => SITE_FORMS[w]);
  if (sites.length && !sites.every((w) => SITE_FORMS[w].some((f) => stems.has(fold(f)) || text.includes(` ${f} `)))) return false;
  // A site's words count as its forms here too ("kidneys" by a creatinine line).
  return salient.some((w) => [...subjectForms(w, question), ...(SITE_FORMS[w] ?? [])].some((f) => {
    if (LATIN_WORD.test(f)) return stems.has(fold(f)) || text.includes(` ${f} `);
    // A Latin name of several words ("chest x-ray"): every word, in any order ("X-ray Chest PA view").
    if (/^[a-z0-9' -]+$/.test(f)) return contentWords(f).every((w) => stems.has(fold(w)));
    return text.includes(f);
  }));
}
