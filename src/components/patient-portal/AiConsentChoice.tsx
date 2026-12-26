"use client";

import { useState } from "react";
import { tAi } from "@/lib/i18nAi";
import type { LanguageCode } from "@/lib/i18nShell";

/**
 * RAG Phase 6b — the person's own AI choice (POST /api/patient/person/consents, purpose AI_ASSISTANCE), outside the
 * AI panels (src/components/ai never writes anything). Off until the person turns it on, explained in the app
 * language; turning it off stops the AI over their record at once. A proxy sees only that it is off.
 */
export function AiConsentChoice({ granted, proxy, ui, title, onChanged }: { granted: boolean; proxy: boolean; ui: LanguageCode; title: string; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  async function decide(decision: "GRANTED" | "DECLINED") {
    setBusy(true);
    await fetch("/api/patient/person/consents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ purpose: "AI_ASSISTANCE", decision }) }).catch(() => undefined);
    setBusy(false);
    onChanged();
  }
  if (granted) {
    return proxy ? null : <button type="button" onClick={() => decide("DECLINED")} disabled={busy} className="text-[12px] text-text-secondary underline underline-offset-2">{tAi("ai.turnOff", ui)}</button>;
  }
  return (
    <section className="rounded-2xl border border-hairline bg-black/[0.015] p-4" aria-label={title} dir={ui === "ur" ? "rtl" : "ltr"}>
      <h2 className="text-[13.5px] font-semibold">{tAi("ai.consentTitle", ui)}</h2>
      {proxy ? <p className="mt-1 text-[13px] text-text-secondary">{tAi("ai.proxyOff", ui)}</p> : (
        <>
          <p className="mt-1 text-[13px] text-text-secondary">{tAi("ai.consentBody", ui)}</p>
          <button type="button" onClick={() => decide("GRANTED")} disabled={busy} className="mt-3 rounded-full bg-cyan px-4 py-1.5 text-[12.5px] font-medium text-ink disabled:opacity-50">{tAi("ai.turnOn", ui)}</button>
        </>
      )}
    </section>
  );
}
