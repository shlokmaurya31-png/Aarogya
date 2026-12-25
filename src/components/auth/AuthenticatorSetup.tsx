"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RecoveryCodes } from "./RecoveryCodes";

/** Decision 3b: turn on an authenticator app for your own account (POST /api/account/mfa: begin, then confirm). */
export function AuthenticatorSetup({ backHref }: { backHref: string }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { fetch("/api/account/mfa").then((r) => r.json()).then((d) => setEnabled(!!d.enabled)).catch(() => setEnabled(false)); }, []);
  const post = (body: object) => fetch("/api/account/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  async function begin() {
    setError(null);
    const r = await post({ action: "begin" });
    const d = await r.json().catch(() => ({}));
    if (r.ok) setKey(d.secret); else setError(d?.error ?? "Couldn't start. Try again.");
  }
  async function confirm(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const r = await post({ action: "confirm", code });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { document.cookie = "aarogya_mfa_due=; Max-Age=0; path=/"; setEnabled(true); setKey(null); if (d.recoveryCodes?.length) setCodes(d.recoveryCodes); router.refresh(); } else setError(d?.error ?? "That code didn't work.");
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-slate-900">Authenticator app</h1>
        {enabled === null ? <p className="mt-2 text-sm text-slate-600">Loading…</p> : codes ? <RecoveryCodes codes={codes} onDone={() => setCodes(null)} /> : enabled ? (
          <p className="mt-2 text-sm text-slate-700" data-testid="mfa-on">Your authenticator app is on. Sign-in asks for its code.</p>
        ) : !key ? (
          <>
            <p className="mt-1 text-sm text-slate-600">Add Aarogya to an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password or similar), then enter the code it shows.</p>
            <button onClick={begin} className="mt-4 rounded bg-slate-800 px-3 py-2 font-medium text-white">Show my setup key</button>
          </>
        ) : (
          <form onSubmit={confirm} className="mt-4 space-y-3">
            <p className="text-sm text-slate-700">Setup key (a time-based key; shown only now):</p>
            <p className="break-all rounded bg-slate-100 p-2 font-mono text-sm text-slate-900">{key.replace(/(.{4})/g, "$1 ").trim()}</p>
            <label className="block text-sm text-slate-700">Code from the app<input required inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" className="mt-1 w-full rounded border border-slate-300 px-3 py-2 tracking-widest" /></label>
            <button type="submit" className="w-full rounded bg-slate-800 px-3 py-2 font-medium text-white">Turn on</button>
          </form>
        )}
        {error ? <p role="alert" className="mt-3 text-sm text-red-800">{error}</p> : null}
        <p className="mt-4 text-sm"><Link href={backHref} className="text-slate-700 underline">Back</Link></p>
      </div>
    </main>
  );
}
