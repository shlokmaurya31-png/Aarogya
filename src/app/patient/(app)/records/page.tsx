"use client";

import { Card, SectionTitle, Empty, Unavailable, usePatientData, formatDate, formatDateTime } from "@/components/patient-portal/ui";
import { useState } from "react";
import dynamic from "next/dynamic";
import { translateShell } from "@/lib/i18nShell";
import { SectionHeader, pill } from "@/components/kit";
import { TimelineCard, TrendGrid } from "@/components/patient-portal/RecordCards";
import { usePxT } from "@/lib/patient/pxI18n";
import type { PersonSnapshot } from "@/lib/patient/personSnapshot";
import { useLanguageStore } from "@/store/useLanguageStore";
// RAG Phase 6b: the AI panel loads when the person opens it (its strings in eleven languages would put this screen
// over perf:mobile's budget), as on the reports and household screens.
const PatientAi = dynamic(() => import("@/components/ai/PatientAi").then((m) => m.PatientAi), { ssr: false });

interface RecordsData {
  visits: { date: string; department: string | null; statusLabel: string; reason: string | null }[];
  problems: { name: string; since: string | null }[];
  allergies: { substance: string; reaction: string | null; severity: string | null }[];
  timeline: { timestamp: string; type: string; summary: string; department: string | null }[];
}

export default function RecordsPage() {
  const { state } = usePatientData<RecordsData>("/api/patient/records");
  const ui = useLanguageStore((s) => s.language);
  const { t, lang, dir } = usePxT();
  const snap = usePatientData<PersonSnapshot>("/api/patient/person/overview").state;
  const [aiOpen, setAiOpen] = useState(false);
  if (state.status === "loading" || snap.status === "loading") return <div lang={lang} dir={dir}><Empty>{t("home.loading")}</Empty></div>;
  const r = state.status === "ok" ? state.data : null;
  const own = snap.status === "ok" ? snap.data : null;
  const down = <Empty>{t("home.unavailable")}</Empty>;
  return (
    <div className="space-y-5">
      <div lang={lang} dir={dir} className="flex flex-col gap-4">
        <SectionHeader title={t("rec.title")} subtitle={t("rec.sub")}
          action={aiOpen ? undefined : <button type="button" onClick={() => setAiOpen(true)} className={`${pill.plain} min-h-11`}>{translateShell("patient.aiOpen", ui)}</button>} />
        {/* RAG Phase 6b: questions about my own records (uploads included), the timeline, questions for my visit. */}
        {aiOpen ? <PatientAi modes={["PATIENT_QA", "HEALTH_TIMELINE", "PREVISIT_QUESTIONS"]} /> : null}
        {own?.trends.status === "OK" ? <TrendGrid trends={own.trends.data} /> : <Card>{down}</Card>}
        <TimelineCard max={40} items={own?.timeline.status === "OK" ? own.timeline.data : down} />
        <h2 className="mt-2 text-[15px] font-semibold">{t("rec.full")}</h2>
      </div>

      {!r ? <Unavailable label="Your hospital record" /> : <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Card>
          <SectionTitle>Active conditions</SectionTitle>
          {r.problems.length ? <ul className="space-y-1">{r.problems.map((p, i) => <li key={i} className="text-[13px]">{p.name}<span className="text-text-tertiary"> · since {formatDate(p.since)}</span></li>)}</ul> : <Empty>None recorded.</Empty>}
        </Card>
        <Card>
          <SectionTitle>Allergies</SectionTitle>
          {r.allergies.length ? <ul className="space-y-1">{r.allergies.map((a, i) => <li key={i} className="text-[13px]">{a.substance}{a.severity ? ` (${a.severity})` : ""}</li>)}</ul> : <Empty>None recorded.</Empty>}
        </Card>
      </div>

      <Card>
        <SectionTitle>Visits</SectionTitle>
        {r.visits.length ? (
          <ul className="space-y-2">{r.visits.slice(0, 20).map((v, i) => <li key={i} className="flex justify-between text-[13px]"><span>{v.department ?? "Visit"}{v.reason ? ` — ${v.reason}` : ""}</span><span className="text-text-tertiary">{formatDate(v.date)} · {v.statusLabel}</span></li>)}</ul>
        ) : <Empty>No visits recorded.</Empty>}
      </Card>

      <Card>
        <SectionTitle>Timeline</SectionTitle>
        {r.timeline.length ? (
          <ul className="space-y-2">{r.timeline.slice(0, 40).map((t, i) => <li key={i} className="border-l-2 border-hairline pl-3 text-[13px]"><span className="text-text-tertiary">{formatDateTime(t.timestamp)}</span> · {t.summary}</li>)}</ul>
        ) : <Empty>Nothing to show yet.</Empty>}
      </Card>
      </>}
    </div>
  );
}
