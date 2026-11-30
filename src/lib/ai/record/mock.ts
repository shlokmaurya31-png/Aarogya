import { phrase } from "@/lib/rag/phrases";
import { MODES } from "@/lib/rag/modes";
import { stem } from "@/lib/rag/stem";
import { assertAiPermit } from "./permit";
import type { AnswerRequest, AnswerSentence, RecordAnswer, RecordAnswerProvider } from "./types";

/**
 * Week 4b — the deterministic, offline answer provider (CI and local; never
 * over real data). Extractive: every factual sentence is a line of a source,
 * copied verbatim and cited, so it echoes what it was given (the leak gate
 * relies on that: anything retrieved would surface) and never invents a value.
 *
 *   CHART_QA, EXPLAIN_REPORT follow-ups,  the lines sharing the most (stemmed)
 *   KNOWLEDGE_QA
 *                                         words with the question, counting
 *                                         their entry's context line (at most 5;
 *                                         RAG Phase 3: a list question — diagnoses,
 *                                         medicines — has more than three lines;
 *                                         British and US spellings fold:
 *                                         haemoglobin, hemoglobin)
 *   VISIT_BRIEF, NURSE_HANDOFF,           every line, in the order given
 *   HEALTH_TIMELINE, EXPLAIN_REPORT
 *   PREVISIT_QUESTIONS                    one question per source, naming it
 *
 * Patient-facing answers open with a fixed line in the reader's language.
 */
const MOCK_MODEL = "mock-record-1";
const STOP = new Set(["the", "a", "an", "of", "is", "was", "are", "were", "what", "which", "when", "her", "his", "their", "did", "does", "do", "on", "in", "for", "to", "and", "or", "with", "any", "has", "have", "had", "this", "that", "patient", "my", "me", "i", "show", "tell", "about", "last", "latest", "current", "recent", "most"]);

export function contentWords(text: string): string[] {
  // Combining marks and zero-width joiners are part of a word (Indic scripts; RAG Phase 1 fix).
  return text.toLowerCase().normalize("NFKC").split(/[^\p{L}\p{M}\p{N}\u200C\u200D]+/u).filter((w) => w.length > 1 && !STOP.has(w));
}

function lines(text: string): string[] {
  return text.split("\n").map((l) => l.trim()).filter(Boolean);
}

export const mockRecordAnswer: RecordAnswerProvider = {
  id: "mock",
  async answerFromRecord(req: AnswerRequest, permit): Promise<RecordAnswer> {
    assertAiPermit(permit);
    if (permit.real) throw new Error("The mock answer provider never answers over real data.");
    if (!req.sources.length) return { outcome: "NO_RECORD", sentences: [], model: MOCK_MODEL, inputTokens: 0, outputTokens: 0 };
    const all = req.sources.flatMap((s) => lines(s.text).map((text) => ({ text, n: s.n, context: s.context })));
    const out: AnswerSentence[] = [];
    const patient = MODES[req.mode].audience === "PATIENT";
    if (req.mode === "PREVISIT_QUESTIONS") {
      out.push({ text: phrase(req.language, "youCouldAsk"), citations: [], kind: "GUIDANCE" });
      for (const s of req.sources.slice(0, 5)) out.push({ text: `${s.context.replace(/^\[|\]$/g, "")}?`, citations: [s.n], kind: "FACT" });
    } else if (req.question && (req.mode === "CHART_QA" || req.mode === "EXPLAIN_REPORT" || req.mode === "KNOWLEDGE_QA" || req.mode === "PATIENT_QA")) {
      // A line's words, and those of the entry it belongs to (its context line: "Imaging report · X-ray Chest PA view").
      const fold = (w: string) => stem(w.replace(/ae/g, "e").replace(/oe/g, "e"));
      const terms = new Set(contentWords(req.question).map(fold));
      const scored = all.map((l, i) => ({ ...l, i, score: [...new Set([...contentWords(l.text), ...contentWords(l.context)].map(fold))].filter((w) => terms.has(w)).length })).filter((l) => l.score > 0);
      scored.sort((a, b) => b.score - a.score || a.i - b.i);
      // No line shares a word with the question: the sources retrieval chose are the answer (RAG Phase 3: a reader's facts).
      const top = (scored.length ? scored : all.slice(0, 5).map((x, i) => ({ ...x, i, score: 0 }))).slice(0, 5);
      // Disagreements are shown (§2): a patient-provided line brings the verified line on the same subject, first.
      const subject = (ctx: string) => ctx.split(" · ")[1]?.toLowerCase().split(/\s+/).map(stem) ?? [];
      const picked: typeof top = [];
      for (const l of top) {
        if (/patient-provided/.test(l.context)) {
          const words = subject(l.context);
          const verified = all.map((x, i) => ({ ...x, i, score: 0 })).find((x) => /· verified\]$/.test(x.context) && words.some((w) => subject(x.context).includes(w)) && !picked.some((p) => p.i === x.i));
          if (verified) picked.push(verified);
        }
        if (!picked.some((p) => p.i === l.i)) picked.push(l);
      }
      if (patient) out.push({ text: phrase(req.language, "reportSays"), citations: [], kind: "GUIDANCE" });
      for (const l of picked) out.push({ text: l.text, citations: [l.n], kind: "FACT" });
    } else {
      if (patient) out.push({ text: phrase(req.language, req.mode === "EXPLAIN_REPORT" ? "reportSays" : "recordShows"), citations: [], kind: "GUIDANCE" });
      for (const l of all.slice(0, 48)) out.push({ text: l.text, citations: [l.n], kind: "FACT" });
    }
    return { outcome: "ANSWERED", sentences: out, model: MOCK_MODEL, inputTokens: 0, outputTokens: 0 };
  },
};
