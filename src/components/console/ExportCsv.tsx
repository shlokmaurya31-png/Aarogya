"use client";
import { useState } from "react";

/** Console 2 (§12): export what's on screen as CSV (aggregates, suppressed). A typed reason; every export is audited. */
export function ExportCsv({ view, query }: { view: string; query: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  async function go(e: React.FormEvent) {
    e.preventDefault(); setMsg(null);
    const r = await fetch("/api/console/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ view, query, reason }) });
    if (!r.ok) { setMsg((await r.json().catch(() => ({}))).error ?? "Export refused."); return; }
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${view}.csv`; a.click(); URL.revokeObjectURL(a.href);
    setOpen(false); setReason("");
  }
  return open ? (
    <form onSubmit={go} className="flex flex-wrap items-end gap-2" aria-label="Export as CSV">
      <label className="text-xs text-slate-700 dark:text-slate-300">Reason for the export<input required minLength={5} value={reason} onChange={(e) => setReason(e.target.value)} className="ml-1 rounded border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-800" /></label>
      <button className="rounded bg-slate-800 px-2 py-1 text-xs text-white dark:bg-slate-200 dark:text-slate-900">Download CSV</button>
      {msg ? <p role="alert" className="text-xs text-red-800">{msg}</p> : null}
    </form>
  ) : <button type="button" onClick={() => setOpen(true)} className="rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-600">Export CSV</button>;
}
