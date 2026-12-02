/**
 * RAG Phase 7b (2a) — the one subject gate every answer path passes before any model call or Tier 0 answer: the record
 * AI (every mode, staff and patient, the upload being explained included), knowledge Q&A, the operational readers, and
 * the record-free assistant (/api/chat). It applies the general subject check (abstain.ts subjectCovered) to the
 * evidence that would answer, and a person check the subject check can't make on its own:
 *
 *   - a proxy asking about "my" X-ray asks about themself, not the person whose record they act on: "no record";
 *   - a patient asking about a relative's results ("my son's X-ray") asks about another person's record: "no record"
 *     (a family history question stays a question about the patient's own record);
 *   - the record-free assistant can't see a record, so a question about one's own (or a patient's) results is "no
 *     record" there, pointing to the record assistant, never a model's guess.
 *
 * A trace (test-only observer) records each check, each model call and each Tier 0 answer, so a gate can prove the
 * order on every path (scripts/verify-postgres-ai-subject-gate.ts), and src/lib/rag/subjectGate.test.ts fails if a model
 * call site is not traced.
 *
 * STATUS: the person words are PENDING NATIVE-SPEAKER AND CLINICAL REVIEW, as the subject tables are.
 */
import { subjectCovered } from "./abstain";
import { hasAnyForm, subjectsOf, type SubjectKind } from "./subjects";

export type GatePath = "RECORD" | "KNOWLEDGE" | "OPS" | "GENERAL";
export type TraceEvent = { kind: "subject-check"; path: GatePath; ok: boolean } | { kind: "model" | "tier0"; path: GatePath };

let observer: ((e: TraceEvent) => void) | null = null;
/** Tests only: observe the checks, model calls and Tier 0 answers, in order. */
export function setSubjectTraceForTest(fn: ((e: TraceEvent) => void) | null): void { observer = fn; }
/** Every model call and every Tier 0 answer says so, just before it happens. */
export function traceAnswer(kind: "model" | "tier0", path: GatePath): void { observer?.({ kind, path }); }

/** First person singular, as owner or subject ("my", "I"): the asker. Not the object ("show me her X-ray" is about her). */
const SELF = ["my", "i", "mine", "i'm", "i've", "मेरा", "मेरी", "मेरे", "मैं", "माझा", "माझी", "माझे", "मी", "আমার", "আমি", "என்", "எனது", "நான்", "నా", "నేను",
  "ನನ್ನ", "ನಾನು", "എന്റെ", "ഞാൻ", "મારું", "મારી", "મારા", "હું", "ମୋର", "ମୁଁ", "میرا", "میری", "میرے"];
/** Another person, by relation (with SELF: "my son's X-ray"). */
const RELATIVE = ["mother", "father", "mom", "dad", "mum", "son", "daughter", "child", "children", "kid", "baby", "wife", "husband", "spouse", "partner", "brother", "sister",
  "grandmother", "grandfather", "grandma", "grandpa", "aunt", "uncle", "cousin", "nephew", "niece", "in-law", "mother-in-law", "father-in-law",
  "माँ", "मां", "माता", "पिता", "पापा", "बेटा", "बेटे", "बेटी", "पत्नी", "पति", "भाई", "बहन", "आई", "वडील", "मुलगा", "मुलगी", "মা", "বাবা", "ছেলে", "মেয়ে", "স্ত্রী", "স্বামী",
  "அம்மா", "அப்பா", "மகன்", "மகள்", "மனைவி", "கணவர்", "అమ్మ", "నాన్న", "కొడుకు", "కూతురు", "భార్య", "భర్త", "ಅಮ್ಮ", "ಅಪ್ಪ", "ಮಗ", "ಮಗಳು", "ಹೆಂಡತಿ", "ಗಂಡ",
  "അമ്മ", "അച്ഛൻ", "മകൻ", "മകൾ", "ഭാര്യ", "ഭർത്താവ്", "માતા", "પિતા", "દીકરો", "દીકરી", "પત્ની", "પતિ", "ମା", "ବାପା", "ପୁଅ", "ଝିଅ", "ماں", "والد", "بیٹا", "بیٹی", "بیوی", "شوہر"];
/** A patient spoken of by staff (the general assistant has no record of them). */
const THIRD = ["her", "his", "their", "she", "he", "the patient", "this patient", "patient's", "उसका", "उसकी", "उसके", "इनका", "इनकी"];
/** Words that ask about a record even with no typed subject ("my reports"). */
const RECORD_WORDS = ["report", "reports", "result", "results", "test", "tests", "scan", "scans", "medicine", "medicines", "medication", "medications", "prescription", "prescriptions", "diagnosis", "record", "records", "रिपोर्ट", "दवा", "दवाई", "जांच"];
/** Kinds that name a record result rather than a symptom or a word to explain. */
const RESULT_KINDS: SubjectKind[] = ["STUDY", "ANALYTE", "TEST"];

export interface GateInput {
  path: GatePath;
  question?: string | null;
  /** The texts that would answer, best first. */
  evidence: readonly string[];
  audience?: "STAFF" | "PATIENT";
  /** The record access path: "OWN", "PROXY", … (the record path only). */
  accessPath?: string;
  /** The subject check's options (a reader's facts: typed subjects only, an allergy list whatever the medicine). */
  typedOnly?: boolean;
  ignore?: readonly SubjectKind[];
  /** Only these subject kinds count (the operational readers: the medicines a stock question names). */
  only?: readonly SubjectKind[];
}
export type GateResult = { ok: true } | { ok: false; reason: "SUBJECT" | "PERSON" | "NO_RECORD_HERE" };

/** Who the question is about: the asker, a relative of the asker, or not said. */
export function personOf(question: string): "SELF" | "RELATIVE" | null {
  // A possessive names the person ("my son's X-ray"): "son's" is "son".
  const q = question.replace(/['’]s\b/gi, "");
  const self = hasAnyForm(q, SELF), rel = hasAnyForm(q, RELATIVE);
  if (rel) return "RELATIVE";
  return self ? "SELF" : null;
}

export function subjectGate(input: GateInput): GateResult {
  const r = check(input);
  observer?.({ kind: "subject-check", path: input.path, ok: r.ok });
  return r;
}

function check(input: GateInput): GateResult {
  const q = input.question?.trim();
  if (!q) return { ok: true };
  const found = subjectsOf(q);
  const kinds = new Set(found.subjects.map((s) => s.kind));
  const person = personOf(q);
  const namesResult = RESULT_KINDS.some((k) => kinds.has(k)) || (kinds.has("BODY") && kinds.has("STUDY"));
  // The record-free assistant: a question about one's own results, or a patient's, has no record here.
  if (input.path === "GENERAL") {
    const aboutSomeone = person !== null || (input.audience === "STAFF" && hasAnyForm(q, THIRD));
    return aboutSomeone && namesResult ? { ok: false, reason: "NO_RECORD_HERE" } : { ok: true };
  }
  if (input.path === "RECORD" && input.audience === "PATIENT") {
    const aboutRecord = found.subjects.length > 0 || hasAnyForm(q, RECORD_WORDS);
    // A proxy's "my …" is about themself; a patient's "my son's …" about another person (a family history question is
    // about her own record).
    if (input.accessPath === "PROXY" && person === "SELF" && !hasAnyForm(q, THIRD) && aboutRecord) return { ok: false, reason: "PERSON" };
    if (input.accessPath === "OWN" && person === "RELATIVE" && !found.familyHistory && namesResult) return { ok: false, reason: "PERSON" };
  }
  const ignore = input.only ? (["ANALYTE", "TEST", "STUDY", "BODY", "LATERALITY", "ZONE", "SPECIMEN", "MEDICINE", "CONDITION", "MODIFIER"] as SubjectKind[]).filter((k) => !input.only!.includes(k)) : input.ignore;
  if (input.only && !found.subjects.some((s) => input.only!.includes(s.kind))) return { ok: true };
  const covered = subjectCovered(q, input.evidence, { typedOnly: input.typedOnly, ignore });
  return covered === false ? { ok: false, reason: "SUBJECT" } : { ok: true };
}
