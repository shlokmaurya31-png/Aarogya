"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * One console action: a small form posting { op, ...fixed, ...fields } to /api/console/act. Fields are typed by the
 * person (a reason, a code); `fixed` are the target's identifiers. A field named "params.x" goes into `params`.
 * Shows the server's answer; refreshes the page on success.
 */
export type Field = { name: string; label: string; type?: "text" | "password" | "select"; options?: string[]; required?: boolean };

export function ConsoleAction({ op, label, fixed = {}, fields = [], danger = false }: { op: string; label: string; fixed?: Record<string, unknown>; fields?: Field[]; danger?: boolean }) {
  const router = useRouter();
  const [values, setValues] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const params: Record<string, unknown> = { ...((fixed.params as Record<string, unknown>) ?? {}) };
    const top: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(values)) { if (k.startsWith("params.")) params[k.slice(7)] = v; else top[k] = v; }
    const body = { op, ...fixed, ...top, ...(Object.keys(params).length ? { params } : {}) };
    const r = await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) {
      setMsg({ ok: true, text: d?.executeAfter ? `Requested: runs after ${d.executeAfter} unless cancelled.` : d?.id && op === "dangerous.request" ? "Requested: waits for a second owner or admin." : d?.account === null ? "No account matches." : "Done." });
      setValues({});
      router.refresh();
    } else setMsg({ ok: false, text: d?.error ?? `Refused (${r.status}).` });
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2" aria-label={label}>
      {fields.map((f) => (
        <label key={f.name} className="flex flex-col text-xs text-slate-700 dark:text-slate-300">
          {f.label}
          {f.type === "select" ? (
            <select required={f.required ?? true} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className="mt-1 rounded border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-800">
              <option value="">Choose…</option>
              {f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : (
            <input type={f.type ?? "text"} required={f.required ?? true} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              autoComplete={f.type === "password" ? "one-time-code" : "off"} inputMode={f.name === "code" ? "numeric" : undefined}
              className="mt-1 w-44 rounded border border-slate-300 px-2 py-1 text-sm dark:border-slate-600 dark:bg-slate-800" />
          )}
        </label>
      ))}
      <button type="submit" disabled={busy} className={`rounded px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60 ${danger ? "bg-red-700 hover:bg-red-800" : "bg-slate-800 hover:bg-slate-900"}`}>{busy ? "Working…" : label}</button>
      {msg ? <p role="status" className={`w-full text-xs ${msg.ok ? "text-emerald-800" : "text-red-800"}`}>{msg.text}</p> : null}
    </form>
  );
}

export const REASON: Field = { name: "reason", label: "Reason" };
export const CODE: Field = { name: "code", label: "Authenticator code", type: "password" };
