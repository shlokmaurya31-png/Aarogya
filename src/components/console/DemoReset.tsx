"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Clinic pilot (f): reset the demo clinic. The new demo login's password is shown here once (it is stored only as a
 * hash): copy it before leaving the page. The previous demo login stops working.
 */
export function DemoReset() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ email: string; password: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function reset() {
    setBusy(true); setErr(null); setOut(null);
    const r = await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "demo.reset" }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) { setOut({ email: d.email, password: d.password }); router.refresh(); } else setErr(d?.error ?? `Refused (${r.status}).`);
  }
  return (
    <div className="flex flex-col gap-2">
      <button type="button" disabled={busy} onClick={() => void reset()} className="w-fit rounded-md border border-cc-line-strong bg-cc-surface px-3 py-1.5 text-sm" data-testid="demo-reset">Reset the demo clinic</button>
      {out ? (
        <div role="status" className="rounded-md border border-cc-line-strong p-3 text-sm" data-testid="demo-login">
          <p>Demo login: <code data-testid="demo-email">{out.email}</code></p>
          <p>Password (shown once): <code data-testid="demo-password">{out.password}</code></p>
        </div>
      ) : null}
      {err ? <p role="alert" className="text-sm text-red-700">{err}</p> : null}
    </div>
  );
}
