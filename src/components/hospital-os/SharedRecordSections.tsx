"use client";

import { useEffect, useState } from "react";
import { Pill, FlaskConical, TriangleAlert, Scan, FileText, Upload, Stethoscope, HeartPulse, NotebookPen } from "lucide-react";
import type { LanguageCode } from "@/lib/i18nShell";
import { useLanguageStore } from "@/store/useLanguageStore";
import en from "@/lib/sharing/i18n/en";
import { contentParts, fillText, frequencyText, labelOf, sharedDate, type SharedDict } from "@/lib/sharing/labels";

/**
 * Week 4c — a shared record as the doctor sees it (docs/CONSENT_SHARING_DESIGN.md §2, §8), in the Hospital OS and in
 * the clinic: the sections the patient shared and allergies (always), nothing else. A section that wasn't shared isn't
 * rendered; the header says what was shared. Every code is shown as words in the app language (src/lib/sharing/labels.ts).
 * The patient's uploaded files open through a 5-minute signed URL after the server's access check.
 */
export interface SharedRecordData {
  shared: { categories: string[]; sensitiveCategories: string[]; period: { from: string | null; to: string | null }; expiresAt: string | null; legacy: boolean };
  allergies: { id: string; substance: string; reaction: string | null; severity: string | null; verification?: string | null }[];
  medicationOrders?: { id: string; drugName: string; dose: string; noStrength?: boolean; route?: string | null; frequency?: string | null; status: string; createdAt: string }[];
  labResults?: { id: string; test: string; value: string; unit: string | null; flag: string | null; resultedAt: string }[];
  imagingReports?: { id: string; study: string; modality?: string | null; description?: string | null; impression: string; reportedAt: string }[];
  dischargeSummaries?: { id: string; dischargedAt: string; dischargeType: string | null; summary?: unknown }[];
  conditions?: {
    diagnoses: { id: string; diagnosis: string; type?: string | null; status: string; recordedAt: string }[];
    problems: { id: string; diagnosis: string; status: string; severity?: string | null; recordedAt: string }[];
  };
  vitals?: { id: string; hr: number | null; sbp: number | null; dbp: number | null; rr: number | null; spo2: number | null; tempC: number | null; recordedAt: string }[];
  clinicalNotes?: { id: string; type: string; content: unknown; signedAt: string }[];
  uploads?: {
    documents: { id: string; title: string; uploadedAt: string }[];
    entries: { id: string; kind?: string; text: string; parts?: Record<string, string>; handwritten?: boolean; byProxy?: boolean; date: string }[];
  };
  /** Patient experience: records the patient pulled from a hospital through ABDM (only when they ticked it). */
  abdm?: { id: string; title: string; hipName: string; recordedAt: string; entries: unknown }[];
}

const LOADERS: Record<Exclude<LanguageCode, "en">, () => Promise<{ default: SharedDict }>> = {
  hi: () => import("@/lib/sharing/i18n/hi"), bn: () => import("@/lib/sharing/i18n/bn"), mr: () => import("@/lib/sharing/i18n/mr"), te: () => import("@/lib/sharing/i18n/te"),
  ta: () => import("@/lib/sharing/i18n/ta"), gu: () => import("@/lib/sharing/i18n/gu"), ur: () => import("@/lib/sharing/i18n/ur"), kn: () => import("@/lib/sharing/i18n/kn"),
  or: () => import("@/lib/sharing/i18n/or"), ml: () => import("@/lib/sharing/i18n/ml"),
};

/** Opens an upload: the server checks the share, then returns a 5-minute signed URL. */
function OpenUpload({ shareRef, id, title, d }: { shareRef: string; id: string; title: string; d: SharedDict }) {
  const [state, setState] = useState<"idle" | "busy" | "gone">("idle");
  async function open() {
    setState("busy");
    const r = await fetch(`/api/hospital/shares/${shareRef}/documents/${id}/download`).catch(() => null);
    const body = r?.ok ? await r.json().catch(() => null) : null;
    if (body?.url) { window.open(body.url, "_blank", "noopener"); setState("idle"); } else setState("gone");
  }
  return (
    <li className="flex items-center justify-between gap-2">
      <span>{title}</span>
      {state === "gone" ? <span className="text-[11.5px] text-text-tertiary">{d["ui.gone"]}</span> : (
        <button onClick={open} disabled={state === "busy"} className="rounded-md border border-hairline px-2 py-0.5 text-[11.5px] hover:border-brand/40 disabled:opacity-50" aria-label={`${d["ui.open"]} ${title}`}>{d["ui.open"]}</button>
      )}
    </li>
  );
}

function Section({ icon, title, count, children }: { icon: React.ReactNode; title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-hairline bg-card p-4" aria-label={title}>
      <div className="mb-2.5 flex items-center gap-2">
        <span className="text-brand [&>svg]:size-[15px]">{icon}</span>
        <p className="text-[13px] font-semibold">{title}</p>
        {typeof count === "number" && <span className="text-[11px] text-text-tertiary">({count})</span>}
      </div>
      {children}
    </section>
  );
}

/** The newest `first` items; the rest behind "Show n more", so nothing shared is left out silently. */
function Items<T extends { id: string }>({ d, rows, first, empty, children }: { d: SharedDict; rows: T[]; first: number; empty?: string; children: (row: T) => React.ReactNode }) {
  if (!rows.length) return <p className="text-[12.5px] text-text-tertiary">{empty ?? d["ui.none"]}</p>;
  const list = (xs: T[]) => <ul className="space-y-1.5 text-[12.5px] text-text-secondary">{xs.map((r) => <li key={r.id}>{children(r)}</li>)}</ul>;
  return (
    <>
      {list(rows.slice(0, first))}
      {rows.length > first ? <details className="mt-1.5"><summary className="cursor-pointer text-[12px] underline">{fillText(d["ui.more"], { n: rows.length - first })}</summary><div className="mt-1.5">{list(rows.slice(first))}</div></details> : null}
    </>
  );
}

const Strong = ({ children }: { children: React.ReactNode }) => <bdi className="font-medium text-text-primary">{children}</bdi>;
const dots = (...xs: (string | null | undefined | false)[]) => xs.filter(Boolean).join(" · ");
const Meta = ({ text }: { text: string }) => (text ? <span className="text-text-tertiary"> · {text}</span> : null);

function Content({ d, lang, value }: { d: SharedDict; lang: LanguageCode; value: unknown }) {
  return <>{contentParts(d, lang, value).map((p, i) => <span key={i} className="block">{p.label ? `${p.label}: ` : ""}<bdi>{p.text}</bdi></span>)}</>;
}

function vitalsText(d: SharedDict, v: NonNullable<SharedRecordData["vitals"]>[number]): string {
  return [
    v.hr != null && `${d["vit.hr"]} ${v.hr}`, v.sbp != null && v.dbp != null && `${d["vit.bp"]} ${v.sbp}/${v.dbp}`, v.rr != null && `${d["vit.rr"]} ${v.rr}`,
    v.spo2 != null && `${d["vit.spo2"]} ${v.spo2}%`, v.tempC != null && `${d["vit.temp"]} ${v.tempC} °C`,
  ].filter(Boolean).join(", ");
}

/** An entry from the patient's own document: what it is, then its values as they confirmed them. */
function entryText(d: SharedDict, e: NonNullable<SharedRecordData["uploads"]>["entries"][number]): string {
  const p = e.parts;
  if (!p || !e.kind) return e.text;
  const body = [p.form && labelOf(d, "form", p.form), p.name, p.strength, p.dose, p.frequency && frequencyText(d, p.frequency), p.text, p.substance, p.reaction, p.analyte, p.value, p.unit].filter(Boolean).join(" ");
  return `${labelOf(d, "kind", e.kind)}: ${body}`;
}

function abdmText(d: SharedDict, entries: unknown): string {
  if (!Array.isArray(entries)) return "";
  return entries.map((x) => [x?.display, x?.value, x?.unit, x?.text].filter((v): v is string => typeof v === "string").join(" ")).filter(Boolean).join(" · ");
}

/** The shared-record labels in the app language (English until the chosen language has loaded). */
export function useSharedDict(): { lang: LanguageCode; d: SharedDict } {
  const language = useLanguageStore((s) => s.language);
  const [loaded, setLoaded] = useState<{ lang: LanguageCode; d: SharedDict }>({ lang: "en", d: en });
  useEffect(() => {
    let live = true;
    if (language !== "en") LOADERS[language]?.().then((m) => { if (live) setLoaded({ lang: language, d: m.default }); }).catch(() => undefined);
    return () => { live = false; };
  }, [language]);
  const ready = language !== "en" && loaded.lang === language;
  return { lang: ready ? language : "en", d: ready ? loaded.d : en };
}

export function SharedRecordSections({ data, shareRef }: { data: SharedRecordData; shareRef?: string }) {
  const { lang, d } = useSharedDict();
  return <SharedRecordView data={data} shareRef={shareRef} lang={lang} d={d} />;
}

/** The view itself, given its language (tested for all 11 in SharedRecordSections.test.ts). */
export function SharedRecordView({ data, shareRef, lang, d }: { data: SharedRecordData; shareRef?: string; lang: LanguageCode; d: SharedDict }) {
  const s = data.shared;
  const day = (iso: string | null | undefined) => sharedDate(lang, iso);
  return (
    <div className="space-y-4" lang={lang}>
      <p className="rounded-xl border border-hairline bg-fill-subtle px-3 py-2 text-[12px] text-text-secondary" data-testid="shared-summary">
        {dots(
          fillText(d["ui.shared"], { list: [...s.categories, "ALLERGIES"].map((c) => labelOf(d, "cat", c)).join(", ") }),
          s.period.from && fillText(d["ui.from"], { date: day(s.period.from) }),
          s.period.to && fillText(d["ui.to"], { date: day(s.period.to) }),
          s.sensitiveCategories.length > 0 && fillText(d["ui.sensitive"], { list: s.sensitiveCategories.map((c) => labelOf(d, "sens", c)).join(", ") }),
          s.expiresAt && fillText(d["ui.until"], { date: sharedDate(lang, s.expiresAt, true) }),
        )}
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        <Section icon={<TriangleAlert />} title={d["cat.ALLERGIES"]} count={data.allergies.length}>
          <Items d={d} rows={data.allergies} first={100} empty={d["ui.noAllergies"]}>{(a) => (
            <span className="text-danger"><bdi>{a.substance}</bdi>{a.reaction ? <>: <bdi>{a.reaction}</bdi></> : null}{a.severity || a.verification ? ` (${[labelOf(d, "sev", a.severity), labelOf(d, "ver", a.verification)].filter(Boolean).join(", ")})` : ""}</span>
          )}</Items>
        </Section>
        {data.medicationOrders && (
          <Section icon={<Pill />} title={d["cat.PRESCRIPTIONS"]} count={data.medicationOrders.length}>
            <Items d={d} rows={data.medicationOrders} first={20}>{(m) => <><Strong>{m.drugName}{m.noStrength ? `, ${d["ui.noStrength"]},` : ""} {m.dose}</Strong><Meta text={dots(frequencyText(d, m.frequency), labelOf(d, "route", m.route), labelOf(d, "med", m.status), day(m.createdAt))} /></>}</Items>
          </Section>
        )}
        {data.labResults && (
          <Section icon={<FlaskConical />} title={d["cat.LABS"]} count={data.labResults.length}>
            <Items d={d} rows={data.labResults} first={30}>{(l) => (
              <span className={l.flag && l.flag !== "NORMAL" ? "text-amber" : ""}><bdi>{l.test}: {l.value}{l.unit ? ` ${l.unit}` : ""}</bdi>{l.flag && l.flag !== "NORMAL" ? ` (${labelOf(d, "flag", l.flag)})` : ""}<Meta text={day(l.resultedAt)} /></span>
            )}</Items>
          </Section>
        )}
        {data.imagingReports && (
          <Section icon={<Scan />} title={d["cat.IMAGING"]} count={data.imagingReports.length}>
            <Items d={d} rows={data.imagingReports} first={20}>{(r) => <><Strong>{r.modality ? dots(labelOf(d, "mod", r.modality), r.description) : r.study}</Strong><Meta text={day(r.reportedAt)} /><br /><bdi>{r.impression}</bdi></>}</Items>
          </Section>
        )}
        {data.dischargeSummaries && (
          <Section icon={<FileText />} title={d["cat.DISCHARGE_SUMMARIES"]} count={data.dischargeSummaries.length}>
            <Items d={d} rows={data.dischargeSummaries} first={20}>{(x) => <>{d["ui.discharged"]} {day(x.dischargedAt)}<Meta text={labelOf(d, "dis", x.dischargeType)} /><Content d={d} lang={lang} value={x.summary} /></>}</Items>
          </Section>
        )}
        {data.conditions && (
          <Section icon={<Stethoscope />} title={d["cat.CONDITIONS"]} count={data.conditions.diagnoses.length + data.conditions.problems.length}>
            <Items d={d} first={30} rows={[
              ...data.conditions.problems.map((p) => ({ id: p.id, name: p.diagnosis, meta: dots(d["ui.problem"], labelOf(d, "cond", p.status), labelOf(d, "sev", p.severity), day(p.recordedAt)) })),
              ...data.conditions.diagnoses.map((x) => ({ id: x.id, name: x.diagnosis, meta: dots(labelOf(d, "dx", x.type), labelOf(d, "cond", x.status), day(x.recordedAt)) })),
            ]}>{(c) => <><Strong>{c.name}</Strong><Meta text={c.meta} /></>}</Items>
          </Section>
        )}
        {data.vitals && (
          <Section icon={<HeartPulse />} title={d["cat.VITALS"]} count={data.vitals.length}>
            <Items d={d} rows={data.vitals} first={10}>{(v) => <>{vitalsText(d, v) || "-"}<Meta text={day(v.recordedAt)} /></>}</Items>
          </Section>
        )}
        {data.clinicalNotes && (
          <Section icon={<NotebookPen />} title={d["cat.CLINICAL_NOTES"]} count={data.clinicalNotes.length}>
            <Items d={d} rows={data.clinicalNotes} first={10}>{(n) => <><Strong>{labelOf(d, "note", n.type)}</Strong><Meta text={day(n.signedAt)} /><Content d={d} lang={lang} value={n.content} /></>}</Items>
          </Section>
        )}
        {data.uploads && (
          <Section icon={<Upload />} title={d["cat.UPLOADS"]} count={data.uploads.entries.length}>
            {data.uploads.entries.length || !data.uploads.documents.length ? (
              <Items d={d} rows={data.uploads.entries} first={30}>{(e) => <><bdi>{entryText(d, e)}</bdi><Meta text={dots(e.handwritten && d["ui.handwritten"], e.byProxy && d["ui.byProxy"], day(e.date))} /></>}</Items>
            ) : null}
            {data.uploads.documents.length > 0 && (shareRef ? (
              <ul className="mt-2 space-y-1 text-[12.5px] text-text-secondary" aria-label={d["ui.files"]}>{data.uploads.documents.map((x) => <OpenUpload key={x.id} shareRef={shareRef} id={x.id} title={x.title} d={d} />)}</ul>
            ) : <p className="mt-2 text-[12.5px] text-text-tertiary">{d["ui.files"]}: {data.uploads.documents.map((x) => x.title).join(", ")}</p>)}
          </Section>
        )}
        {data.abdm && (
          <Section icon={<Upload />} title={d["cat.ABDM"]} count={data.abdm.length}>
            <Items d={d} rows={data.abdm} first={20}>{(r) => <><Strong>{r.title}</Strong><Meta text={dots(r.hipName, day(r.recordedAt))} /><br /><bdi>{abdmText(d, r.entries)}</bdi></>}</Items>
          </Section>
        )}
      </div>
    </div>
  );
}
