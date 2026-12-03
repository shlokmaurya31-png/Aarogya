"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Authenticator enrolment for a console account: a new secret (shown once, to type into the app), then a code. */
export function ConsoleEnrol() {
  const router = useRouter();
  const [secret, setSecret] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function begin() {
    setError(null);
    const r = await fetch("/api/account/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "begin" }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) setSecret(d); else setError(d?.error ?? "Couldn't start.");
  }
  async function confirm(e: React.FormEvent) {
    e.preventDefault(); setError(null);
    const r = await fetch("/api/account/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "confirm", code }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { router.push("/console"); router.refresh(); } else setError(d?.error ?? "That code didn't work.");
  }
  if (!secret) return <div className="mt-4"><button onClick={begin} className="rounded bg-cc-accent px-3 py-2 font-medium text-cc-accent-ink">Show my setup key</button>{error ? <p role="alert" className="mt-2 text-sm text-cc-bad">{error}</p> : null}</div>;
  return (
    <form onSubmit={confirm} className="mt-4 space-y-3">
      <p className="text-sm text-cc-ink-2">Setup key (enter it in the app as a time-based key; it is shown only now):</p>
      <p className="break-all rounded bg-cc-surface-2 p-2 font-mono text-sm text-cc-ink">{secret.secret.replace(/(.{4})/g, "$1 ").trim()}</p>
      <p className="break-all text-xs text-cc-ink-2">Or open: <a href={secret.otpauthUri} className="underline">{secret.otpauthUri.split("?")[0]}</a></p>
      <label className="block text-sm text-cc-ink-2">Code from the app<input required inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" className="mt-1 w-full rounded border border-cc-line-strong px-3 py-2 tracking-widest" /></label>
      {error ? <p role="alert" className="text-sm text-cc-bad">{error}</p> : null}
      <button type="submit" className="w-full rounded bg-cc-accent px-3 py-2 font-medium text-cc-accent-ink">Turn on</button>
    </form>
  );
}
