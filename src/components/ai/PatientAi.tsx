"use client";

import { useCallback, useEffect, useState } from "react";
import { useLanguageStore } from "@/store/useLanguageStore";
import { tAi } from "@/lib/i18nAi";
import { AiConsentChoice } from "@/components/patient-portal/AiConsentChoice";
import { PatientRecordAi, type PatientAiMode } from "./PatientRecordAi";

/**
 * Week 4b; RAG Phase 6b — the AI panel in the patient portal, over the person's own records, or (with `memberPersonId`)
 * a household proxy's over a member's, within the proxy's grant. Per-person AI consent: off until the person turns it
 * on (AiConsentChoice, in the app language); turning it off stops the AI over their record at once (the server refuses
 * every request). A proxy can't turn it on for a member. Access is decided on every request.
 */
interface Me { patients: { patientId: string }[]; language: string; aiConsent?: string; modes?: string[] }

export function PatientAi({ modes, documentId, appointmentId, title, memberPersonId }: { modes: PatientAiMode[]; documentId?: string; appointmentId?: string | null; title?: string; memberPersonId?: string }) {
  const ui = useLanguageStore((s) => s.language);
  const [me, setMe] = useState<Me | null>(null);
  const load = useCallback(() => {
    fetch(`/api/ai/me${memberPersonId ? `?memberPersonId=${encodeURIComponent(memberPersonId)}` : ""}`).then((r) => (r.ok ? r.json() : null)).then(setMe).catch(() => undefined);
  }, [memberPersonId]);
  useEffect(() => { load(); }, [load]);
  const patientId = me?.patients?.[0]?.patientId;
  if (!me || !patientId) return null;
  const heading = title ?? tAi(memberPersonId ? "ai.memberTitle" : "ai.panelTitle", ui);
  const granted = me.aiConsent === "GRANTED";
  if (!granted) return <AiConsentChoice granted={false} proxy={!!memberPersonId} ui={ui} title={heading} onChanged={load} />;
  const allowed = modes.filter((m) => !me.modes || me.modes.includes(m));
  return (
    <div className="space-y-2">
      <PatientRecordAi key={patientId} patientId={patientId} modes={allowed} documentId={documentId} appointmentId={appointmentId} defaultLanguage={me.language} ui={ui} title={heading} onConsentRequired={load} />
      <AiConsentChoice granted proxy={!!memberPersonId} ui={ui} title={heading} onChanged={load} />
    </div>
  );
}
