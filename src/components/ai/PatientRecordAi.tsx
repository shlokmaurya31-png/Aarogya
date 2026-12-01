"use client";

import { useId, useState } from "react";
import { Sparkles, ShieldCheck, AlertTriangle } from "lucide-react";
import { createSseParser } from "@/lib/ai/sse";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";
import { tAi as translate } from "@/lib/i18nAi";

/**
 * RAG Phase 6b — the AI over a person's own records in the patient portal
 * (and a household proxy's, over a member's, within the grant): questions
 * about their records (PATIENT_QA, uploads included), explain a report, the
 * health timeline, questions for the next visit. Everything in plain language
 * in the chosen language, each line in its own direction (Urdu right to left;
 * numbers, units and Latin medicine names keep theirs), labelled as the
 * server sends it ("AI explanation, not a diagnosis. Ask your doctor.", the
 * line labels), and its citations openable only through
 * GET /api/ai/sources/:id (access checked again, now).
 *
 * The fixed lines (the urgent message, a critical value's message, "no
 * record" and what was searched) come from the server, in the language, with
 * no model wording. The panel only asks and opens sources: it never writes.
 */
export type PatientAiMode = "PATIENT_QA" | "EXPLAIN_REPORT" | "HEALTH_TIMELINE" | "PREVISIT_QUESTIONS";
const NEEDS_QUESTION: PatientAiMode[] = ["PATIENT_QA"];

interface Sentence { text: string; citations: number[]; labels: string[]; kind: "FACT" | "GUIDANCE" }
interface Citation { n: number; title: string; origin: string; sourceRef?: string }

function Source({ c, ui }: { c: Citation; ui: LanguageCode }) {
  const [state, setState] = useState<{ open: boolean; text?: string; title?: string; refused?: boolean }>({ open: false });
  const id = useId();
  async function toggle() {
    if (state.open) { setState({ open: false }); return; }
    const res = c.sourceRef ? await fetch(`/api/ai/sources/${encodeURIComponent(c.sourceRef)}`, { cache: "no-store" }).catch(() => null) : null;
    if (!res || !res.ok) { setState({ open: true, refused: true }); return; }
    const d = (await res.json()) as { title: string; text: string };
    setState({ open: true, title: d.title, text: d.text });
  }
  return (
    <li className="text-[12px]">
      <button type="button" onClick={toggle} aria-expanded={state.open} aria-controls={id} className="inline-flex min-h-6 min-w-6 items-center text-start underline-offset-2 hover:underline">
        <span className="text-cyan">[{c.n}]</span> <bdi>{c.title}</bdi>
      </button>
      {c.origin === "PATIENT_PROVIDED" && <span className="ms-1 text-text-secondary">· {translate("ai.label.patient-provided", ui)}</span>}
      {c.origin === "IMPORTED" && <span className="ms-1 text-text-secondary">· {translate("ai.label.imported", ui)}</span>}
      {state.open && (
        <div id={id} role="region" aria-label={`[${c.n}]`} className="mt-1 rounded-md border border-hairline p-2" dir="auto">
          {state.refused ? translate("ai.cantOpen", ui) : <><p className="font-medium"><bdi>{state.title}</bdi></p><p className="mt-0.5 whitespace-pre-wrap" dir="auto">{state.text}</p></>}
        </div>
      )}
    </li>
  );
}

export function PatientRecordAi({ patientId, modes, documentId, appointmentId, defaultLanguage, ui, title, onConsentRequired }: {
  patientId: string; modes: PatientAiMode[]; documentId?: string; appointmentId?: string | null; defaultLanguage: string; ui: LanguageCode; title: string; onConsentRequired?: () => void;
}) {
  const [mode, setMode] = useState<PatientAiMode>(modes[0]);
  const [question, setQuestion] = useState("");
  // The answer language follows the page's language (what the person is reading in) until they pick one here.
  const [picked, setPicked] = useState<string | null>(null);
  const language = picked ?? (ui || defaultLanguage);
  const setLanguage = setPicked;
  const [label, setLabel] = useState<string | null>(null);
  const [sentences, setSentences] = useState<Sentence[]>([]);
  const [citations, setCitations] = useState<Citation[]>([]);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qid = useId();
  const lid = useId();
  const t = (k: string) => translate(k, ui);

  async function ask(answerLanguage?: string) {
    if (NEEDS_QUESTION.includes(mode) && !question.trim()) return;
    setBusy(true); setError(null); setSentences([]); setCitations([]); setOutcome(null); setLabel(null);
    const body = {
      mode, patientId, language: answerLanguage ?? language,
      ...(mode === "EXPLAIN_REPORT" && documentId ? { documentId } : {}),
      ...(mode === "PREVISIT_QUESTIONS" && appointmentId ? { appointmentId } : {}),
      ...((mode === "PATIENT_QA" || mode === "EXPLAIN_REPORT") && question.trim() ? { question: question.trim() } : {}),
    };
    try {
      const res = await fetch("/api/ai/ask", { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, body: JSON.stringify(body) });
      if (!res.ok || !res.body) {
        const e = await res.json().catch(() => ({}));
        if (e.error === "AI_CONSENT_REQUIRED" || e.error === "AI_AI_DECLINED") { onConsentRequired?.(); return; }
        // A refusal with its own sentence (the person's daily AI allowance, in their language) is shown as it is.
        setError(e.message ?? t("ai.unavailable"));
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const feed = createSseParser();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const ev of feed(decoder.decode(value, { stream: true }))) {
          if (ev.event === "meta") setLabel((ev.data as { label: string }).label);
          else if (ev.event === "sentence") setSentences((s) => [...s, ev.data as Sentence]);
          else if (ev.event === "citations") setCitations(ev.data as Citation[]);
          else if (ev.event === "done") {
            const d = ev.data as { outcome: string; message?: string };
            setOutcome(d.outcome);
            if (d.message) setError(d.message);
          }
        }
      }
    } catch {
      setError(t("ai.unavailable"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-2xl border border-hairline bg-black/[0.015] p-4" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={15} className="text-cyan" aria-hidden />
        <h2 className="text-[13.5px] font-semibold">{title}</h2>
        {modes.length > 1 && (
          <div className="ms-auto flex flex-wrap gap-1.5" role="group" aria-label={title}>
            {modes.map((m) => (
              <button key={m} type="button" aria-pressed={m === mode} onClick={() => { setMode(m); setSentences([]); setOutcome(null); setLabel(null); setError(null); }}
                className={`rounded-full border px-2.5 py-1 text-[11.5px] ${m === mode ? "border-cyan/40 bg-cyan/10 text-cyan" : "border-hairline text-text-secondary"}`}>
                {t(`ai.mode.${m}`)}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(mode === "PATIENT_QA" || (mode === "EXPLAIN_REPORT" && documentId)) && (
          <>
            <label htmlFor={qid} className="sr-only">{t("ai.question")}</label>
            <input id={qid} value={question} dir="auto" onChange={(e) => setQuestion(e.target.value.slice(0, 1000))} onKeyDown={(e) => e.key === "Enter" && ask()}
              className="min-w-0 flex-1 rounded-md border border-hairline bg-transparent px-2.5 py-2 text-[13px] outline-none focus:border-cyan/40" />
          </>
        )}
        <label htmlFor={lid} className="sr-only">{t("ai.language")}</label>
        <select id={lid} value={language} onChange={(e) => setLanguage(e.target.value)} className="rounded-md border border-hairline bg-transparent px-2 py-2 text-[12.5px]">
          {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.nativeLabel}</option>)}
        </select>
        <button type="button" onClick={() => void ask()} disabled={busy || (mode === "EXPLAIN_REPORT" && !documentId)} className="rounded-md bg-cyan px-4 py-1.5 text-[12.5px] font-medium text-ink disabled:opacity-50">
          {busy ? t("ai.working") : NEEDS_QUESTION.includes(mode) ? t("ai.ask") : t("ai.generate")}
        </button>
      </div>

      {error && <p role="alert" className="mt-3 flex items-start gap-1.5 text-[12.5px] text-red" dir="auto"><AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" /> <span>{error}</span></p>}
      {label && (
        <div className="mt-3 rounded-xl border border-amber/30 bg-amber/5 p-3" lang={language} dir={language === "ur" ? "rtl" : "ltr"}>
          <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-amber"><ShieldCheck size={12} aria-hidden /> {label}</p>
          <ol className="mt-2 space-y-1.5" aria-live="polite">
            {sentences.map((s, i) => (
              <li key={i} dir="auto" className={`text-[13.5px] leading-snug ${s.kind === "GUIDANCE" ? "font-medium" : ""}`} style={{ unicodeBidi: "plaintext" }}>
                {s.text}
                {s.citations.map((n) => <sup key={n} className="ms-0.5 text-[10px] text-cyan">[{n}]</sup>)}
                {s.labels.length > 0 && <span className="ms-1.5 inline-flex flex-wrap gap-1">{s.labels.map((l) => <span key={l} className="rounded border border-hairline px-1 text-[10.5px] text-text-secondary">{translate(`ai.label.${l}`, ui) === `ai.label.${l}` ? l : translate(`ai.label.${l}`, ui)}</span>)}</span>}
              </li>
            ))}
          </ol>
          {outcome === "REFUSED_SAFETY" && sentences.length === 0 && <p className="mt-2 text-[12px] text-text-secondary">{t("ai.refused")}</p>}
          {outcome === "CITATION_INVALID" && <p className="mt-2 text-[12px] text-text-secondary">{t("ai.stopped")}</p>}
          {/* RAG Phase 7 (3b): not available in this language yet: English is offered (a question typed in another script is retyped). */}
          {outcome === "LANGUAGE_UNAVAILABLE" && (
            <button type="button" className="mt-2 min-h-10 rounded-lg border border-hairline px-3 py-2 text-[12.5px] font-medium"
              onClick={() => { setLanguage("en"); if (/^[\x00-\x7F]*$/.test(question)) void ask("en"); }}>{t("ai.askInEnglish")}</button>
          )}
          {citations.length > 0 && (
            <div className="mt-3 border-t border-hairline pt-2" dir={ui === "ur" ? "rtl" : "ltr"}>
              <p className="text-[11.5px] font-medium text-text-secondary">{t("ai.sources")}</p>
              <ul className="mt-1 space-y-1">{citations.map((c) => <Source key={c.n} c={c} ui={ui} />)}</ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
