"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

/** Console sign-in: the password, then (always, for a console account) the authenticator code, in the form itself. */
export function ConsoleSignIn() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"password" | "code">("password");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    const r = step === "password"
      ? await fetch("/api/scholar-auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) })
      : await fetch("/api/scholar-auth/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    // No authenticator yet: no session either, so the console's own set-up page takes it from here (15 minutes).
    if (d?.code === "MFA_ENROLMENT_REQUIRED") { router.push("/console/enrol"); return; }
    if (!r.ok) { setError(d?.error ?? "Sign-in failed."); return; }
    if (d?.mfaRequired) { setStep("code"); setPassword(""); return; }
    router.push("/console");
    router.refresh();
  }
  return (
    <form onSubmit={submit} className="mt-4 space-y-3">
      {step === "password" ? (
        <>
          <label className="block text-sm text-cc-ink-2">Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" className="mt-1 w-full rounded border border-cc-line-strong px-3 py-2" /></label>
          <label className="block text-sm text-cc-ink-2">Password<input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" className="mt-1 w-full rounded border border-cc-line-strong px-3 py-2" /></label>
        </>
      ) : (
        <label className="block text-sm text-cc-ink-2">Code from your authenticator app<input required inputMode="numeric" pattern="[0-9 ]{6,7}" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" className="mt-1 w-full rounded border border-cc-line-strong px-3 py-2 tracking-widest" /></label>
      )}
      {error ? <p role="alert" className="text-sm text-cc-bad">{error}</p> : null}
      <button type="submit" disabled={busy} className="w-full rounded bg-cc-accent px-3 py-2 font-medium text-cc-accent-ink disabled:opacity-60">{busy ? "Signing in…" : step === "password" ? "Continue" : "Sign in"}</button>
    </form>
  );
}
