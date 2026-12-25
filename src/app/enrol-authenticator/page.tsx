"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { RecoveryCodes } from "@/components/auth/RecoveryCodes";
import { AuthenticatorLanguage } from "@/components/auth/AuthenticatorLanguage";
import { AUTHENTICATOR_TEXT, authenticatorError } from "@/lib/auth/authenticatorText";
import { useDeviceLanguage } from "@/hooks/useDeviceLanguage";

/**
 * Decision 2a: set up the authenticator app your role needs (after sign-in said so). The setup key is shown once; the
 * first code from the app turns it on and signs you in. Works only within 15 minutes of that sign-in.
 */
export default function EnrolAuthenticatorPage() {
  const router = useRouter();
  const { lang, dir, setLanguage } = useDeviceLanguage();
  const w = AUTHENTICATOR_TEXT[lang];
  const [key, setKey] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const post = (body: object) => fetch("/api/scholar-auth/enrol", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  function done() { router.push("/"); router.refresh(); }
  async function begin() {
    setError(null);
    const r = await post({ action: "begin" });
    const d = await r.json().catch(() => ({}));
    if (r.ok) setKey(d); else setError(authenticatorError(w, r.status, d?.code));
  }
  async function confirm(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const r = await post({ action: "confirm", code });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { if (d.recoveryCodes?.length) setCodes(d.recoveryCodes); else done(); } else setError(authenticatorError(w, r.status, d?.code));
  }
  return (
    <main lang={lang} dir={dir} className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6">
        <AuthenticatorLanguage label={w.language} lang={lang} onChange={setLanguage} />
        <h1 className="text-xl font-semibold text-slate-900">{w.title}</h1>
        <p className="mt-1 text-sm text-slate-600">{w.needed} {w.add}</p>
        {codes ? <RecoveryCodes codes={codes} onDone={done} /> : !key ? (
          <div className="mt-4"><button onClick={begin} className="rounded bg-slate-800 px-3 py-2 font-medium text-white">{w.show}</button></div>
        ) : (
          <form onSubmit={confirm} className="mt-4 space-y-3">
            <p className="text-sm text-slate-700">{w.key}</p>
            <p className="break-all rounded bg-slate-100 p-2 font-mono text-sm text-slate-900" dir="ltr">{key.secret.replace(/(.{4})/g, "$1 ").trim()}</p>
            <label className="block text-sm text-slate-700">{w.code}<input required dir="ltr" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" className="mt-1 w-full rounded border border-slate-300 px-3 py-2 tracking-widest" /></label>
            <button type="submit" className="w-full rounded bg-slate-800 px-3 py-2 font-medium text-white">{w.turnOnSignIn}</button>
          </form>
        )}
        {error ? <p role="alert" className="mt-3 text-sm text-red-800">{error}</p> : null}
      </div>
    </main>
  );
}
