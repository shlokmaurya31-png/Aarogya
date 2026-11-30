"use client";

import { useId, useState } from "react";
import { AlertTriangle, BookOpen, FileText, Radio, ShieldCheck, Sparkles } from "lucide-react";
import { createSseParser } from "@/lib/ai/sse";

/**
 * RAG Phase 6a — the AI on the staff surfaces (docs/RAG_IMPLEMENTATION_PLAN.md
 * §8): one panel for the record modes (chart Q&A, the visit brief, the nurse
 * handoff), knowledge Q&A over approved documents and the live hospital state
 * (OPS_QA). Every answer shows:
 *
 *   - its citations, in separate labelled groups (this patient's record,
 *     approved documents, live state); each opens only through
 *     GET /api/ai/sources/:id, which checks again, now, that the viewer may
 *     read it (otherwise it says so and shows nothing);
 *   - the labels: "AI-generated, verify before acting" on every answer,
 *     "pending clinical sign-off" on clinical answers, and per line
 *     "patient-provided", "imported", "approved document" (and the others the
 *     server attaches);
 *   - a "no record" state that says what was searched;
 *   - the facility's token budget message at 100%.
 *
 * Step 6.1: chart Q&A can also ask the approved documents. That is a second,
 * separate request to the knowledge gateway; the two answers and their
 * sources are never mixed and are shown as two labelled groups.
 *
 * The AI never writes to the record: this panel only asks and opens sources.
 * It has no control that orders, notes, prescribes or changes a status
 * (scripts/verify-postgres-ai-never-writes.ts and its static check).
 */
export type StaffRecordMode = "CHART_QA" | "VISIT_BRIEF" | "NURSE_HANDOFF";
export type StaffAiTool =
  | { kind: "RECORD"; mode: StaffRecordMode; patientId: string; appointmentId?: string | null; withKnowledge?: boolean; question?: string; placeholder?: string }
  | { kind: "KNOWLEDGE"; question?: string; placeholder?: string }
  | { kind: "OPS"; question?: string; placeholder?: string };

interface Sentence { text: string; citations: number[]; labels: string[]; kind: "FACT" | "GUIDANCE" }
interface Citation { n: number; sourceType: string; origin: string; title: string; recordedAt: string; translated: boolean; handwritten: boolean; sourceRef?: string }
export interface StaffAnswer { group: "RECORD" | "KNOWLEDGE" | "OPS"; sentences: Sentence[]; citations: Citation[]; outcome: string | null; tier: number | null; searched: string[]; error: string | null; budget: boolean }

const NEEDS_QUESTION = (t: StaffAiTool) => t.kind !== "RECORD" || t.mode === "CHART_QA";
const OUTCOME_TEXT: Record<string, string> = {
  REFUSED_SAFETY: "This isn't something the assistant can answer.",
  CITATION_INVALID: "The answer couldn't be checked against its sources, so it was stopped.",
  ERROR: "The assistant is unavailable right now.",
  RATE_LIMITED: "The assistant is paused for now.",
};
const GROUP_TITLE: Record<StaffAnswer["group"], string> = { RECORD: "From this patient's record", KNOWLEDGE: "From approved documents (not about this patient)", OPS: "Live hospital state" };
const ORIGIN_LABEL: Record<string, string> = { VERIFIED: "verified", PATIENT_PROVIDED: "patient-provided", IMPORTED: "imported" };

const empty = (group: StaffAnswer["group"]): StaffAnswer => ({ group, sentences: [], citations: [], outcome: null, tier: null, searched: [], error: null, budget: false });

/** One request through the gateway the tool names; the answer as the panel shows it. Exported for the tests. */
export async function askOnce(tool: StaffAiTool, question: string, group: StaffAnswer["group"] = tool.kind): Promise<StaffAnswer> {
  const out = empty(group);
  const fail = (status: number, e: { error?: string; message?: string }) => {
    out.budget = e.error === "FACILITY_TOKEN_BUDGET";
    out.error = e.message ?? (status === 429 ? "Too many requests — try again in a minute." : status === 404 ? "Not available for this patient." : status === 403 ? "Not available for your role." : (e.error ?? "Something went wrong."));
  };
  try {
    if (group === "OPS") {
      const res = await fetch("/api/ai/ops/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { fail(res.status, d); return out; }
      return { ...out, sentences: d.sentences ?? [], citations: d.citations ?? [], outcome: d.outcome, tier: d.trace?.tier ?? 0, searched: d.searched ?? [] };
    }
    const url = group === "KNOWLEDGE" ? "/api/ai/knowledge/ask" : "/api/ai/ask";
    const body = group === "KNOWLEDGE" || tool.kind !== "RECORD"
      ? { question }
      : { mode: tool.mode, patientId: tool.patientId, ...(tool.mode === "VISIT_BRIEF" && tool.appointmentId ? { appointmentId: tool.appointmentId } : {}), ...(tool.mode === "CHART_QA" ? { question } : {}) };
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, body: JSON.stringify(body) });
    if (!res.ok || !res.body) { fail(res.status, await res.json().catch(() => ({}))); return out; }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const feed = createSseParser();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const ev of feed(decoder.decode(value, { stream: true }))) {
        if (ev.event === "sentence") out.sentences.push(ev.data as Sentence);
        else if (ev.event === "citations") out.citations = ev.data as Citation[];
        else if (ev.event === "done") {
          const d = ev.data as { outcome: string; tier?: number | null; searched?: string[]; error?: string; message?: string };
          out.outcome = d.outcome; out.tier = d.tier ?? null; out.searched = d.searched ?? [];
          if (d.message || d.error) fail(429, d);
        }
      }
    }
  } catch {
    out.error = "The assistant is unavailable right now.";
  }
  return out;
}

function SourceItem({ c }: { c: Citation }) {
  const [state, setState] = useState<{ open: boolean; text?: string; title?: string; link?: string | null; live?: boolean; refused?: boolean; busy?: boolean }>({ open: false });
  const regionId = useId();
  async function open() {
    if (state.open) { setState({ open: false }); return; }
    if (!c.sourceRef) { setState({ open: true, refused: true }); return; }
    setState({ open: true, busy: true });
    const res = await fetch(`/api/ai/sources/${encodeURIComponent(c.sourceRef)}`, { cache: "no-store" }).catch(() => null);
    if (!res || !res.ok) { setState({ open: true, refused: true }); return; }
    const d = (await res.json()) as { title: string; text: string; link: string | null; live?: { at: string } };
    setState({ open: true, title: d.title, text: d.text, link: d.link, live: !!d.live });
  }
  return (
    <li className="text-[11.5px]">
      <button type="button" onClick={open} aria-expanded={state.open} aria-controls={regionId} className="inline-flex min-h-6 min-w-6 items-center text-left underline-offset-2 hover:underline">
        <span className="text-cyan">[{c.n}]</span> {c.title}
      </button>
      <span className="ml-1 text-text-secondary">· {c.sourceType === "KNOWLEDGE_DOCUMENT" ? "approved document" : c.sourceType === "OPERATIONAL" ? "live" : ORIGIN_LABEL[c.origin] ?? c.origin}{c.handwritten ? " · handwritten" : ""}</span>
      {state.open && (
        <div id={regionId} role="region" aria-label={`Source ${c.n}`} className="mt-1 rounded-md border border-hairline bg-black/[0.02] p-2 text-[12px]">
          {state.busy ? "Opening…" : state.refused
            ? "You can't open this source now: it has changed, or you no longer have access to it."
            : <>
                <p className="font-medium">{state.title}</p>
                <p className="mt-0.5 whitespace-pre-wrap">{state.text}</p>
                {/* RAG Phase 6a: a live value is read again now (never a stored copy); its screen only if the viewer may open it. */}
                {state.live && state.link && <a href={state.link} className="mt-1 inline-block underline underline-offset-2">Open the screen that shows it</a>}
              </>}
        </div>
      )}
    </li>
  );
}

export function StaffAnswerView({ a, clinical }: { a: StaffAnswer; clinical: boolean }) {
  if (a.error) {
    return (
      <p role="alert" className={`mt-3 flex items-start gap-1.5 rounded-md p-2 text-[12.5px] ${a.budget ? "border border-amber/40 bg-amber/5 text-amber" : "text-red"}`}>
        <AlertTriangle size={13} aria-hidden className="mt-0.5 shrink-0" />
        <span>{a.budget ? <><strong>AI token budget reached. </strong>{a.error}</> : a.error}</span>
      </p>
    );
  }
  if (!a.outcome) return null;
  const Icon = a.group === "KNOWLEDGE" ? BookOpen : a.group === "OPS" ? Radio : FileText;
  return (
    <section aria-label={GROUP_TITLE[a.group]} className="mt-3 rounded-xl border border-amber/30 bg-amber/5 p-3">
      <h3 className="flex items-center gap-1.5 text-[12px] font-semibold"><Icon size={13} aria-hidden /> {GROUP_TITLE[a.group]}</h3>
      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="inline-flex items-center gap-1 rounded border border-amber/40 px-1.5 py-0.5 font-medium text-amber"><ShieldCheck size={11} aria-hidden /> AI-generated, verify before acting</span>
        {clinical && a.group !== "OPS" && <span className="rounded border border-hairline px-1.5 py-0.5 text-text-secondary">pending clinical sign-off</span>}
        {a.tier === 0 && a.outcome === "ANSWERED" && <span className="rounded border border-hairline px-1.5 py-0.5 text-text-secondary">read straight from the {a.group === "KNOWLEDGE" ? "documents" : a.group === "OPS" ? "live state" : "record"}, no model</span>}
      </p>
      {a.outcome === "NO_RECORD" ? (
        <div className="mt-2 text-[12.5px]" role="status">
          <p className="font-medium">{a.group === "KNOWLEDGE" ? "Not in the approved documents." : a.group === "OPS" ? "Not in the live hospital state." : "No record of this."}</p>
          {a.searched.length > 0 && <p className="mt-0.5 text-text-secondary">Searched: {a.group === "RECORD" ? `this patient's ${a.searched.join(", ")} (what you may see now)` : a.searched.join("; ")}.</p>}
        </div>
      ) : (
        <ol className="mt-2 space-y-1.5" aria-live="polite">
          {a.sentences.map((s, i) => (
            <li key={i} className={`text-[13px] leading-snug ${s.kind === "GUIDANCE" ? "text-text-secondary" : ""}`}>
              {s.text}
              {s.citations.map((n) => <sup key={n} className="ml-0.5 text-[10px] text-cyan">[{n}]</sup>)}
              {s.labels.length > 0 && <span className="ml-1.5 inline-flex flex-wrap gap-1">{s.labels.map((l) => <span key={l} className="rounded border border-hairline px-1 text-[10px] text-text-secondary">{l}</span>)}</span>}
            </li>
          ))}
        </ol>
      )}
      {a.outcome && a.outcome !== "ANSWERED" && a.outcome !== "NO_RECORD" && <p className="mt-2 text-[12px] text-text-secondary">{OUTCOME_TEXT[a.outcome] ?? a.outcome}</p>}
      {a.citations.length > 0 && (
        <div className="mt-3 border-t border-hairline pt-2">
          <p className="text-[11px] font-medium text-text-secondary">Sources ({GROUP_TITLE[a.group].toLowerCase()}) — each opens only if you may read it now</p>
          <ul className="mt-1 space-y-1">{a.citations.map((c) => <SourceItem key={c.n} c={c} />)}</ul>
        </div>
      )}
    </section>
  );
}

const TOOL_LABEL = (t: StaffAiTool) => t.kind === "KNOWLEDGE" ? "Ask approved documents" : t.kind === "OPS" ? "Ask the live state" : t.mode === "CHART_QA" ? "Ask about the chart" : t.mode === "VISIT_BRIEF" ? "Visit brief" : "Nurse handoff";

export function StaffAiPanel({ title, tools, labels, clinicalKnowledge = true }: { title: string; tools: StaffAiTool[]; labels?: string[]; /** Whether this surface's documents are clinical ("pending clinical sign-off" on their answers). */ clinicalKnowledge?: boolean }) {
  const [i, setI] = useState(0);
  const tool = tools[Math.min(i, tools.length - 1)];
  const [question, setQuestion] = useState(tool?.question ?? "");
  const [alsoDocs, setAlsoDocs] = useState(false);
  const [answers, setAnswers] = useState<StaffAnswer[]>([]);
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  if (!tool) return null;

  async function ask() {
    const q = question.trim();
    if (NEEDS_QUESTION(tool) && !q) return;
    setBusy(true); setAnswers([]);
    const runs: Promise<StaffAnswer>[] = [askOnce(tool, q)];
    // Step 6.1: the approved documents, asked separately (another gateway), shown as their own group.
    if (tool.kind === "RECORD" && tool.mode === "CHART_QA" && tool.withKnowledge && alsoDocs) runs.push(askOnce({ kind: "KNOWLEDGE" }, q, "KNOWLEDGE"));
    setAnswers(await Promise.all(runs));
    setBusy(false);
  }

  return (
    <section className="rounded-2xl border border-hairline bg-black/[0.015] p-4" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles size={15} className="text-cyan" aria-hidden />
        <h2 className="text-[13.5px] font-semibold">{title}</h2>
        {tools.length > 1 && (
          <div className="ml-auto flex flex-wrap gap-1.5" role="group" aria-label="What to ask">
            {tools.map((t, k) => (
              <button key={k} type="button" aria-pressed={k === i} onClick={() => { setI(k); setAnswers([]); setQuestion(t.question ?? ""); }}
                className={`rounded-full border px-2.5 py-1 text-[11.5px] ${k === i ? "border-cyan/40 bg-cyan/10 text-cyan" : "border-hairline text-text-secondary hover:bg-black/[0.03]"}`}>
                {labels?.[k] ?? TOOL_LABEL(t)}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {NEEDS_QUESTION(tool) && (
          <>
            <label htmlFor={inputId} className="sr-only">Question</label>
            <input id={inputId} value={question} onChange={(e) => setQuestion(e.target.value.slice(0, 600))} onKeyDown={(e) => e.key === "Enter" && ask()}
              placeholder={tool.placeholder ?? (tool.kind === "KNOWLEDGE" ? "e.g. How long to rub hands with alcohol rub?" : tool.kind === "OPS" ? "e.g. How many beds are free?" : "e.g. What was the latest creatinine?")}
              className="min-w-0 flex-1 rounded-md border border-hairline bg-transparent px-2.5 py-2 text-[12.5px] outline-none focus:border-cyan/40" />
          </>
        )}
        <button type="button" onClick={ask} disabled={busy} className="rounded-md bg-cyan px-4 py-1.5 text-[12.5px] font-medium text-ink hover:brightness-110 disabled:opacity-50">
          {busy ? "Working…" : NEEDS_QUESTION(tool) ? "Ask" : "Generate"}
        </button>
      </div>
      {tool.kind === "RECORD" && tool.mode === "CHART_QA" && tool.withKnowledge && (
        <label className="mt-2 flex items-center gap-1.5 text-[12px] text-text-secondary">
          <input type="checkbox" checked={alsoDocs} onChange={(e) => setAlsoDocs(e.target.checked)} />
          Also search approved documents (asked separately, shown as their own group)
        </label>
      )}
      <div aria-live="polite">{answers.map((a, k) => <StaffAnswerView key={`${a.group}-${k}`} a={a} clinical={a.group === "RECORD" || (a.group === "KNOWLEDGE" && clinicalKnowledge)} />)}</div>
    </section>
  );
}
