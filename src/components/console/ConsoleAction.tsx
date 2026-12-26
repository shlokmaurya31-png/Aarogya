"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { clearConfirmation, showConfirmation } from "./shell/confirmation";
import { act, getAssertion } from "./webauthnClient";

/**
 * One console action: a small form posting { op, ...fixed, ...fields } to /api/console/act. Fields are typed by the
 * person (a reason, a code); `fixed` are the target's identifiers. A field named "params.x" goes into `params`.
 * Shows the server's answer; refreshes the page on success. When that refresh takes this form off the screen (the row
 * it acted on is gone), the answer moves to the shell's confirmation bar, so it is never lost before it is read.
 *
 * Command centre §16.2: a dangerous request first asks the server which path it takes. In single-owner mode a guarded
 * kind also needs the member's passkey or security key: the browser signs a challenge bound to this exact action,
 * and the assertion goes with the authenticator code. The result says when it runs (1 hour) and how to cancel.
 */
export type Field = { name: string; label: string; type?: "text" | "password" | "select"; options?: string[]; required?: boolean };

export function ConsoleAction({ op, label, fixed = {}, fields = [], danger = false }: { op: string; label: string; fixed?: Record<string, unknown>; fields?: Field[]; danger?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [values, setValues] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const confirmed = useRef<string | null>(null);
  useEffect(() => () => { if (confirmed.current) showConfirmation({ path: pathname, text: confirmed.current }); }, [pathname]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    confirmed.current = null; clearConfirmation();
    const params: Record<string, unknown> = { ...((fixed.params as Record<string, unknown>) ?? {}) };
    const top: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(values)) { if (k.startsWith("params.")) params[k.slice(7)] = v; else top[k] = v; }
    const body: Record<string, unknown> = { op, ...fixed, ...top, ...(Object.keys(params).length ? { params } : {}) };
    if (op === "dangerous.request") {
      const mode = await act({ op: "dangerous.mode", kind: body.kind, params: body.params });
      if (mode.ok && mode.data.mode === "SINGLE_OWNER") {
        const opts = await act({ op: "dangerous.passkeyOptions", kind: body.kind, params: body.params });
        if (!opts.ok) { setBusy(false); setMsg({ ok: false, text: String(opts.data.error ?? "A passkey or security key is needed.") }); return; }
        try { body.passkey = { challengeId: opts.data.challengeId, ...(await getAssertion(opts.data.publicKey as Parameters<typeof getAssertion>[0])) }; }
        catch { setBusy(false); setMsg({ ok: false, text: "The security key check was cancelled or failed. Nothing was requested." }); return; }
      }
    }
    const r = await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) {
      const text = d?.mode === "SINGLE_OWNER" ? `Requested with your passkey: runs at ${new Date(d.executeAfter).toLocaleTimeString()} (in 1 hour) unless cancelled. You've been emailed; cancel from Approvals.`
        : d?.mode === "SINGLE_OWNER_INSTANT" ? "Done (single owner: this one runs at once)."
        : d?.executeAfter ? `Requested: runs after ${d.executeAfter} unless cancelled.` : d?.id && op === "dangerous.request" ? "Requested: waits for a second owner or admin." : d?.account === null ? "No account matches." : "Done.";
      confirmed.current = `${label}: ${text}`;
      setMsg({ ok: true, text });
      setValues({});
      router.refresh();
    } else setMsg({ ok: false, text: d?.error ?? `Refused (${r.status}).` });
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2" aria-label={label}>
      {fields.map((f) => (
        <label key={f.name} className="flex flex-col text-xs text-cc-ink-2">
          {f.label}
          {f.type === "select" ? (
            <select required={f.required ?? true} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} className="mt-1 rounded-md border border-cc-line-strong bg-cc-surface px-2 py-1 text-sm text-cc-ink">
              <option value="">Choose…</option>
              {f.options!.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          ) : (
            <input type={f.type ?? "text"} required={f.required ?? true} value={values[f.name] ?? ""} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              autoComplete={f.type === "password" ? "one-time-code" : "off"} inputMode={f.name === "code" ? "numeric" : undefined}
              className="mt-1 w-44 rounded-md border border-cc-line-strong bg-cc-surface px-2 py-1 text-sm text-cc-ink" />
          )}
        </label>
      ))}
      <button type="submit" disabled={busy} className={`rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-60 ${danger ? "bg-cc-bad text-cc-surface hover:opacity-90" : "bg-cc-accent text-cc-accent-ink hover:opacity-90"}`}>{busy ? "Working…" : label}</button>
      {msg ? <p role="status" className={`w-full text-xs ${msg.ok ? "text-cc-good" : "text-cc-bad"}`}>{msg.text}</p> : null}
    </form>
  );
}

export const REASON: Field = { name: "reason", label: "Reason" };
export const CODE: Field = { name: "code", label: "Authenticator code", type: "password" };
