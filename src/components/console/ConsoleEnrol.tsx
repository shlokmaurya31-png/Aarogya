"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { RecoveryCodes } from "@/components/auth/RecoveryCodes";
import { AuthenticatorLanguage } from "@/components/auth/AuthenticatorLanguage";
import { AUTHENTICATOR_TEXT, authenticatorError } from "@/lib/auth/authenticatorText";
import { useDeviceLanguage } from "@/hooks/useDeviceLanguage";

/**
 * Authenticator enrolment for a console account: a new secret (shown once, to type into the app), then a code, then the
 * recovery codes. `signedIn` false: right after the password, on the enrolment challenge (sign-in gave no session).
 */
export function ConsoleEnrol({ signedIn }: { signedIn: boolean }) {
  const endpoint = signedIn ? "/api/account/mfa" : "/api/scholar-auth/enrol";
  const router = useRouter();
  const { lang, dir, setLanguage } = useDeviceLanguage();
  const w = AUTHENTICATOR_TEXT[lang];
  const [secret, setSecret] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  function done() { router.push("/console"); router.refresh(); }
  const [error, setError] = useState<string | null>(null);
  async function begin() {
    setError(null);
    const r = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "begin" }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) setSecret(d); else setError(authenticatorError(w, r.status, d?.code));
  }
  async function confirm(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const r = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "confirm", code }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { if (d.recoveryCodes?.length) setCodes(d.recoveryCodes); else done(); } else setError(authenticatorError(w, r.status, d?.code));
  }
  const page = (body: React.ReactNode) => (
    <div lang={lang} dir={dir}>
      <AuthenticatorLanguage label={w.language} lang={lang} onChange={setLanguage} />
      <h1 className="text-xl font-semibold text-cc-ink">{w.title}</h1>
      <p className="mt-1 text-sm text-cc-ink-2">{w.consoleNeeds} {w.add}</p>
      {body}
    </div>
  );
  if (codes) return page(<RecoveryCodes codes={codes} onDone={done} />);
  if (!secret) return page(<div className="mt-4"><button onClick={begin} className="rounded bg-cc-accent px-3 py-2 font-medium text-cc-accent-ink">{w.show}</button>{error ? <p role="alert" className="mt-2 text-sm text-cc-bad">{error}</p> : null}{signedIn ? null : <p className="mt-3 text-sm"><a href="/console/login" className="underline">{w.backSignIn}</a></p>}</div>);
  return page(
    <form onSubmit={confirm} className="mt-4 space-y-3">
      <p className="text-sm text-cc-ink-2">{w.key}</p>
      <p className="break-all rounded bg-cc-surface-2 p-2 font-mono text-sm text-cc-ink" dir="ltr">{secret.secret.replace(/(.{4})/g, "$1 ").trim()}</p>
      <p className="break-all text-xs text-cc-ink-2">{w.or} <a dir="ltr" href={secret.otpauthUri} className="underline">{secret.otpauthUri.split("?")[0]}</a></p>
      <label className="block text-sm text-cc-ink-2">{w.code}<input required dir="ltr" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" className="mt-1 w-full rounded border border-cc-line-strong px-3 py-2 tracking-widest" /></label>
      {error ? <p role="alert" className="text-sm text-cc-bad">{error}</p> : null}
      <button type="submit" className="w-full rounded bg-cc-accent px-3 py-2 font-medium text-cc-accent-ink">{w.turnOn}</button>
    </form>,
  );
}
