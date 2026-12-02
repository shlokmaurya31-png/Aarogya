"use client";
import { useEffect, useState } from "react";

/**
 * RAG Phase 8b, decision 2d — the hospital admin's AI switch for their facility. Off at once; back on only while the
 * platform-wide switch is on. Answers that need no model keep working while it's off.
 */
type Status = { enabled: boolean; reason: string | null; changedAt: string | null; platformPaused: boolean };
export function FacilityAiSwitch() {
  const [s, setS] = useState<Status | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { fetch("/api/hospital/ai/facility-switch").then((r) => (r.ok ? r.json() : null)).then(setS).catch(() => undefined); }, []);
  if (!s) return null;
  async function change(e: React.FormEvent) {
    e.preventDefault(); setMsg(null);
    const r = await fetch("/api/hospital/ai/facility-switch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !s!.enabled, reason }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { setS(d); setReason(""); } else setMsg(d?.error ?? "That didn't go through.");
  }
  return (
    <section aria-labelledby="facility-ai" className="mx-auto mb-4 max-w-5xl rounded-lg border border-hairline bg-card p-4">
      <h2 id="facility-ai" className="text-[15px] font-semibold">AI for this hospital: <span data-testid="facility-ai-state">{s.enabled ? "on" : "off"}</span></h2>
      <p className="mt-1 text-[13px] text-text-secondary">{s.enabled ? "Turning it off stops every AI answer that needs a model here, at once. Answers from the record's own data keep working." : `Off${s.reason ? `: ${s.reason}` : ""}.`}{!s.enabled && s.platformPaused ? " AI is paused for the whole platform, so it can't be turned back on yet." : ""}</p>
      <form onSubmit={change} className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-[13px]">Reason<input required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)} className="ml-2 rounded-md border border-hairline bg-card px-2 py-1 text-[13px]" /></label>
        <button type="submit" disabled={!s.enabled && s.platformPaused} className="rounded-md bg-cyan px-3 py-1.5 text-[13px] font-medium text-ink disabled:opacity-50">{s.enabled ? "Turn AI off" : "Turn AI back on"}</button>
      </form>
      {msg ? <p role="alert" className="mt-2 text-[12.5px] text-red">{msg}</p> : null}
    </section>
  );
}
