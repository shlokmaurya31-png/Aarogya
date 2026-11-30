"use client";

import { useEffect, useState } from "react";
import { StaffAiPanel, type StaffAiTool } from "./StaffAiPanel";

/**
 * RAG Phase 6a — the staff surfaces' AI, built from what the caller's role may
 * use (GET /api/ai/me): the record modes for one patient (doctor: chart Q&A
 * with the approved documents beside it, the visit brief; nurse: chart Q&A,
 * the handoff), knowledge Q&A, the live-state readers. Hidden entirely for a
 * role with none of them. Whether a patient may be asked about is decided by
 * the server on every request (the access resolver).
 *
 *   surface   which tools the screen offers, in its order
 */
export type StaffSurface = "chart" | "doctor" | "nurse" | "ward" | "lab" | "radiology" | "pharmacy" | "command" | "billing" | "admin";
interface Me { modes: string[]; appointmentId?: string | null; knowledge?: boolean; ops?: string[]; usage?: boolean }

const KNOWLEDGE_HINT: Partial<Record<StaffSurface, { label: string; placeholder: string }>> = {
  doctor: { label: "Ask approved documents", placeholder: "e.g. When are blood cultures taken in sepsis?" },
  lab: { label: "Explain a result type", placeholder: "e.g. What do our documents say about a raised troponin?" },
  radiology: { label: "Explain a report finding", placeholder: "e.g. What does our protocol say about contrast and kidney function?" },
  pharmacy: { label: "Formulary and SOPs", placeholder: "e.g. How is unopened insulin stored?" },
  billing: { label: "Billing documents", placeholder: "e.g. When is the cashless pre-authorisation sent?" },
  admin: { label: "Admin and billing documents", placeholder: "e.g. What is our policy on cashless claims?" },
};

export function StaffAi({ surface, patientId, title }: { surface: StaffSurface; patientId?: string; title?: string }) {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/ai/me${patientId ? `?patientId=${encodeURIComponent(patientId)}` : ""}`).then((r) => (r.ok ? r.json() : null)).then((d) => alive && setMe(d)).catch(() => undefined);
    return () => { alive = false; };
  }, [patientId]);
  if (!me) return null;
  const tools: StaffAiTool[] = [];
  const labels: string[] = [];
  const add = (t: StaffAiTool, label: string) => { tools.push(t); labels.push(label); };
  const modes = new Set(me.modes ?? []);
  if (patientId) {
    // RAG Phase 6a (Part 1d): on the pharmacy screen, chart Q&A is the medication history (the server reads medicines only).
    if (modes.has("CHART_QA")) add({ kind: "RECORD", mode: "CHART_QA", patientId, withKnowledge: !!me.knowledge, ...(surface === "pharmacy" ? { placeholder: "e.g. Which medicines has this patient been on?" } : {}) }, surface === "pharmacy" ? "Medication history" : "Ask about the chart");
    if (modes.has("VISIT_BRIEF")) add({ kind: "RECORD", mode: "VISIT_BRIEF", patientId, appointmentId: me.appointmentId }, "Visit brief");
    if (modes.has("NURSE_HANDOFF")) add({ kind: "RECORD", mode: "NURSE_HANDOFF", patientId }, "Nurse handoff");
  }
  const crit = (me.ops ?? []).includes("CRITICAL");
  if (surface === "command" && (me.ops ?? []).length) add({ kind: "OPS", placeholder: "e.g. How many beds are free? Any unacknowledged critical results?" }, "Ask the live state");
  if ((surface === "lab" || surface === "radiology") && crit) add({ kind: "OPS", question: "How many critical results are not yet acknowledged?", placeholder: "e.g. Unacknowledged critical results" }, "Critical results now");
  if (me.knowledge) {
    const hint = KNOWLEDGE_HINT[surface] ?? { label: "Ask approved documents", placeholder: "e.g. How long to rub hands with alcohol rub?" };
    add({ kind: "KNOWLEDGE", placeholder: hint.placeholder }, hint.label);
    if (surface === "lab" || surface === "radiology") add({ kind: "KNOWLEDGE", placeholder: "e.g. What is our critical value for potassium?" }, "Critical-value lookup");
  }
  if (!tools.length) return null;
  return (
    <div className="space-y-2">
      <StaffAiPanel title={title ?? "AI assistant (cited, advisory)"} tools={tools} labels={labels} clinicalKnowledge={!["billing", "admin", "command"].includes(surface)} />
      {me.usage && (surface === "billing" || surface === "admin") && <p className="text-[12px] text-text-secondary"><a className="underline underline-offset-2" href="/hospital-os/ai-usage">AI usage report</a> — requests, tokens and estimated cost by facility, role and module.</p>}
    </div>
  );
}
