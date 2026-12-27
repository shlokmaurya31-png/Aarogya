"use client";
import { useEffect, useState } from "react";
import { BACKGROUND_HEADER } from "@/lib/auth/background";
import { useClinicT } from "@/lib/clinic/i18n";
import { cn } from "@/lib/utils";

const SIGN_IN = "/hospital-os/login";
const IDLE_MS = 30 * 60_000;
const KEEP_MS = 2 * 60_000;
const CHECK_MS = 60_000;

/**
 * Sign-out, on every Clinic screen: front-desk PCs are shared. The sign-in page then clears what the browser kept
 * (src/lib/pwa/clearCaches.ts). If the server can't be reached the person is told: they are still signed in.
 */
export function SignOut({ className }: { className?: string }) {
  const { t } = useClinicT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function signOut() {
    setBusy(true); setFailed(false);
    const ok = await fetch("/api/scholar-auth/logout", { method: "POST" }).then((r) => r.ok, () => false);
    if (ok) return window.location.replace(SIGN_IN);
    setBusy(false); setFailed(true);
  }
  return (
    <>
      <button type="button" onClick={() => void signOut()} disabled={busy} data-testid="clinic-sign-out" className={cn("min-h-10 whitespace-nowrap rounded-full border border-hairline-strong bg-card px-3 text-[14px] text-text-secondary disabled:opacity-50", className)}>{t("shell.signOut")}</button>
      {failed ? <p role="alert" className="fixed inset-x-3 top-16 z-20 mx-auto max-w-md rounded-lg border border-hairline bg-card p-3 text-[14px] shadow">{t("shell.signOutFailed")}</p> : null}
    </>
  );
}

/**
 * The 30-minute idle limit, on the screen as well as the server (session.ts): once the session has ended, a screen left
 * open goes to the sign-in page instead of leaving a patient's details up. The server decides, so a second tab in use
 * keeps both signed in; while someone types or taps without the page making a request, one is made for them.
 */
export function IdleWatch() {
  useEffect(() => {
    let lastInput = Date.now(), lastKept = Date.now();
    const ask = async (background: boolean) => {
      const r = await fetch("/api/scholar-auth/me", { cache: "no-store", headers: background ? { [BACKGROUND_HEADER]: "1" } : undefined }).then((x) => (x.ok ? x.json() : null), () => null);
      if (r && !r.user) window.location.replace(SIGN_IN);
    };
    const input = () => {
      lastInput = Date.now();
      if (lastInput - lastKept >= KEEP_MS) { lastKept = lastInput; void ask(false); }
    };
    const check = () => { if (document.visibilityState === "visible" && Date.now() - lastInput >= IDLE_MS) void ask(true); };
    const timer = setInterval(check, CHECK_MS);
    window.addEventListener("pointerdown", input);
    window.addEventListener("keydown", input);
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(timer); window.removeEventListener("pointerdown", input); window.removeEventListener("keydown", input); document.removeEventListener("visibilitychange", check); };
  }, []);
  return null;
}
