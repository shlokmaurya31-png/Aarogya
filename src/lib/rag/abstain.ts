import { contentWords } from "@/lib/ai/record/mock";
import { ABBREVIATIONS } from "./abbreviations";
import { conceptsIn } from "./lexicon";
import { MEDICINE_VARIANTS, canonicalMedicine } from "./medicineNames";
import { stem } from "./stem";
import { classesIn } from "./medicineClasses";
import { synonymForms } from "./synonyms";
import { abbreviationsIn } from "./clinicalAbbreviations";
import { hasAnyForm, isFamilySource, isInactiveSource, subjectsOf, type Subject, type SubjectKind } from "./subjects";

const MAIN = new Set<SubjectKind>(["ANALYTE", "TEST", "STUDY", "BODY", "MEDICINE", "CONDITION"]);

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

const fold = (w: string) => stem(w.replace(/ae/g, "e").replace(/oe/g, "e"));

/**
 * RAG Phase 7, decision 3a: the one general subject check (replacing Phase 6a's specimen rule and Phase 6b's site rule).
 *
 * The typed subjects the question names (subjects.ts: analytes and tests, studies, body parts and organs, sides,
 * specimens, medicines, conditions and their modifiers, in every app language through the tables and the lexicon) must
 * each be in the evidence or linked to it; the anatomic ones (body part, side, study) together in one source; a specimen
 * or a modifier in the same source as what it qualifies. A family history answers only a question about family, and an
 * inactive source (completed, stopped, resolved, superseded) never a question about now. A question naming no typed
 * subject keeps the earlier rule: one of its salient words, or one of their forms, in the evidence.
 *
 * Null when the rule doesn't apply: no typed subject and no salient Latin word, or (untyped only) the best evidence in an
 * Indic script. `evidence` is in rank order, best first.
 */
export function subjectCovered(question: string, evidence: readonly string[], opts: { typedOnly?: boolean; ignore?: readonly SubjectKind[] } = {}): boolean | null {
  const found = subjectsOf(question);
  const { family, familyHistory, now } = found;
  const subjects = opts.ignore ? found.subjects.filter((s) => !opts.ignore!.includes(s.kind)) : found.subjects;
  const salient = salientTerms(question);
  // RAG Phase 7b (2b): a family-history question with no family history in the evidence is "no record", whatever else
  // the question names or doesn't (an Indic question with no typed subject used to fall through to the score).
  if (familyHistory && !evidence.some((t) => isFamilySource(t.normalize("NFC")))) return false;
  if (!subjects.length && !salient.length) return null;
  let items = evidence.map((t) => t.normalize("NFC"));
  // A family history answers only a question about family; a question about family history only a family source.
  if (!family) items = items.filter((t) => !isFamilySource(t));
  if (familyHistory) items = items.filter((t) => isFamilySource(t));
  if (now) items = items.filter((t) => !isInactiveSource(t));
  const covers = (s: Subject, t: string) => s.id === "BILATERAL" ? hasAnyForm(t, s.forms) || (hasAnyForm(t, ["left", "lt"]) && hasAnyForm(t, ["right", "rt"])) : hasAnyForm(t, s.forms);
  const main = subjects.filter((s) => MAIN.has(s.kind));
  if (main.length) {
    if (!main.every((s) => items.some((t) => covers(s, t)))) return false;
    // The anatomic subjects together, in one source: a left knee X-ray doesn't answer a right knee, nor a chest X-ray an abdominal one.
    // RAG Phase 7b (2c): a zone, lobe or position is anatomic too ("left lower zone": the side and the zone in one source).
    const anatomic = subjects.filter((s) => s.kind === "BODY" || s.kind === "LATERALITY" || s.kind === "ZONE" || (s.kind === "STUDY" && subjects.some((x) => x.kind === "BODY" || x.kind === "LATERALITY" || x.kind === "ZONE")));
    if (anatomic.length > 1 && !items.some((t) => anatomic.every((s) => covers(s, t)))) return false;
    // A side with no body part ("left lower zone"), a specimen or a modifier: in a source that covers a main subject.
    const qualifiers = subjects.filter((s) => !MAIN.has(s.kind) && !anatomic.includes(s));
    return qualifiers.every((q) => items.some((t) => covers(q, t) && main.some((m) => covers(m, t))));
  }
  // No typed main subject: the earlier rule, over the sources left, with any side, specimen or modifier in the same source.
  // (Not for a reader's facts, which the router already matched to the question's intent.)
  if (opts.typedOnly || !salient.length) return null;
  if (items.length && INDIC.test(items[0])) return null;
  const qualifiers = subjects;
  const coveredBy = (t: string) => {
    const text = ` ${t.toLowerCase().replace(/\s+/g, " ")} `;
    const stems = new Set(contentWords(text).map(fold));
    return salient.some((w) => subjectForms(w, question).some((f) => {
      if (LATIN_WORD.test(f)) return stems.has(fold(f)) || text.includes(` ${f} `);
      // A Latin name of several words ("chest x-ray"): every word, in any order ("X-ray Chest PA view").
      if (/^[a-z0-9' -]+$/.test(f)) return contentWords(f).every((w) => stems.has(fold(w)));
      return text.includes(f);
    }));
  };
  return items.some((t) => coveredBy(t) && qualifiers.every((q) => covers(q, t)));
}
