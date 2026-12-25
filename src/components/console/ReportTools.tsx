"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { btn, input } from "./ds";

/** Command centre §19: generate a report (template, range, hospital), "this month against last", and schedules. */
const post = async (body: Record<string, unknown>) => { const r = await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); return { ok: r.ok, data: await r.json().catch(() => ({})) as Record<string, unknown> }; };

export function ReportGenerator({ templates, hospitals, initial, canGenerate }: { templates: { id: string; title: string; description: string }[]; hospitals: { id: string; name: string }[]; initial?: string; canGenerate: boolean }) {
  const router = useRouter();
  const [template, setTemplate] = useState(initial ?? templates[0].id);
  const [range, setRange] = useState("7d");
  const [org, setOrg] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const filters = org ? { organizationId: org } : {};
  async function generate(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    const r = await post({ op: "report.generate", template, query: `range=${range}`, filters });
    setBusy(false);
    if (r.ok) router.push(`/console/reports/${r.data.id}`); else setMsg(String(r.data.error ?? "Refused."));
  }
  async function compare() {
    setBusy(true); setMsg(null);
    const r = await post({ op: "report.monthPair", template, filters });
    setBusy(false);
    if (r.ok) router.push(`/console/reports/compare?a=${r.data.a}&b=${r.data.b}`); else setMsg(String(r.data.error ?? "Refused."));
  }
  if (!canGenerate) return <p className="text-sm text-cc-ink-2">Your console role can open and download reports; owners, admins and support generate them.</p>;
  return (
    <form onSubmit={generate} className="flex flex-wrap items-end gap-3" aria-label="Generate a report">
      <label className="flex flex-col text-xs text-cc-ink-2">Template<select value={template} onChange={(e) => setTemplate(e.target.value)} className={`mt-1 ${input}`} data-testid="report-template">{templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
      <label className="flex flex-col text-xs text-cc-ink-2">Range<select value={range} onChange={(e) => setRange(e.target.value)} className={`mt-1 ${input}`}><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option><option value="90d">Last 90 days</option><option value="12m">Last 12 months</option></select></label>
      <label className="flex flex-col text-xs text-cc-ink-2">Hospital{template === "HOSPITAL_OPERATIONS" ? " (required)" : " (optional)"}<select value={org} onChange={(e) => setOrg(e.target.value)} className={`mt-1 ${input}`}><option value="">All</option>{hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
      <button type="submit" disabled={busy} className={btn.primary} data-testid="report-generate">{busy ? "Generating…" : "Generate"}</button>
      <button type="button" disabled={busy} onClick={compare} className={btn.secondary}>This month against last</button>
      {msg ? <p role="alert" className="w-full text-xs text-cc-bad">{msg}</p> : null}
    </form>
  );
}

export function ScheduleForm({ templates, hospitals, members }: { templates: { id: string; title: string }[]; hospitals: { id: string; name: string }[]; members: { userId: string; label: string }[] }) {
  const router = useRouter();
  const [template, setTemplate] = useState(templates[0].id);
  const [cadence, setCadence] = useState("WEEKLY");
  const [org, setOrg] = useState("");
  const [who, setWho] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await post({ op: "report.schedule.create", template, cadence, filters: org ? { organizationId: org } : {}, recipientUserIds: who });
    setMsg(r.ok ? { ok: true, text: `Scheduled: first run ${String(r.data.nextRunAt).slice(0, 16).replace("T", " ")} UTC.` } : { ok: false, text: String(r.data.error ?? "Refused.") });
    if (r.ok) router.refresh();
  }
  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-3" aria-label="Schedule a report">
      <label className="flex flex-col text-xs text-cc-ink-2">Template<select value={template} onChange={(e) => setTemplate(e.target.value)} className={`mt-1 ${input}`}>{templates.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
      <label className="flex flex-col text-xs text-cc-ink-2">How often<select value={cadence} onChange={(e) => setCadence(e.target.value)} className={`mt-1 ${input}`}><option value="WEEKLY">Weekly (Monday 07:00 IST)</option><option value="MONTHLY">Monthly (the 1st, 07:00 IST)</option></select></label>
      <label className="flex flex-col text-xs text-cc-ink-2">Hospital<select value={org} onChange={(e) => setOrg(e.target.value)} className={`mt-1 ${input}`}><option value="">All</option>{hospitals.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>
      <fieldset className="text-xs text-cc-ink-2"><legend>Tell (console members; empty: you)</legend>
        <div className="mt-1 flex max-w-md flex-wrap gap-2">{members.map((m) => <label key={m.userId} className="flex items-center gap-1"><input type="checkbox" checked={who.includes(m.userId)} onChange={(e) => setWho(e.target.checked ? [...who, m.userId] : who.filter((x) => x !== m.userId))} />{m.label}</label>)}</div>
      </fieldset>
      <button type="submit" className={btn.secondary}>Schedule</button>
      {msg ? <p role="status" className={`w-full text-xs ${msg.ok ? "text-cc-good" : "text-cc-bad"}`}>{msg.text}</p> : null}
    </form>
  );
}

export function PrintButton() {
  return <button type="button" onClick={() => window.print()} className={btn.secondary}>Print</button>;
}
