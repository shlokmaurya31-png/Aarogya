/**
 * RAG Phase 7b (OWASP ASVS V2.7/V2.8): the browser's sign-in request, for every sign-in form. The password first; if
 * the account has an authenticator app, the code next (the browser's own prompt), then the same response a password-
 * only sign-in gives. Callers read it exactly as before (res.ok, res.json()).
 */
export async function signInRequest(credentials: { email: string; password: string }): Promise<Response> {
  const res = await fetch("/api/scholar-auth/login", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(credentials),
  });
  if (!res.ok) {
    // Decision 2a: a role that must have an authenticator, past its window: set it up, then sign in.
    if (res.status === 403) {
      const d = await res.clone().json().catch(() => null);
      if (d?.code === "MFA_ENROLMENT_REQUIRED") { window.location.assign(d.enrolUrl ?? "/enrol-authenticator"); return res; }
    }
    return res;
  }
  const data = await res.clone().json().catch(() => null);
  if (!data?.mfaRequired) { await onWardTablet(credentials.password); return res; }
  for (let tries = 0; tries < 3; tries++) {
    const code = window.prompt(tries ? "That code didn't work. Enter the current 6-digit code from your authenticator app:" : "Enter the 6-digit code from your authenticator app:");
    if (!code) break;
    const r = await fetch("/api/scholar-auth/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    if (r.ok) { await onWardTablet(credentials.password); return r; }
    if (r.status === 429) return r;
  }
  return new Response(JSON.stringify({ error: "Sign-in needs the code from your authenticator app." }), { status: 401, headers: { "Content-Type": "application/json" } });
}

/** Decision 3c: on a registered ward tablet, a password sign-in also sets up the offline unlock (best effort). */
async function onWardTablet(password: string): Promise<void> {
  try {
    const ward = await import("@/lib/ward/store");
    if (await ward.isWardTablet()) await ward.setUpOfflineUnlock(password);
  } catch { /* never blocks sign-in */ }
}
