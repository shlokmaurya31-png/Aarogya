"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useClinicT } from "@/lib/clinic/i18n";
import { Pill, TITLE } from "@/components/kit";
import { api, Btn, Field, Note, Panel, TextIn } from "./ui";
import { RxEditor } from "./RxEditor";
import { ReceiptPanel } from "./ReceiptPanel";
import { LabOrderPanel } from "./LabOrderPanel";
import { SharedRecordSections, useSharedDict, type SharedRecordData } from "@/components/hospital-os/SharedRecordSections";
import { pastMedicine, type PastMedicine } from "@/lib/clinic/pastMedicine";

interface View {
  encounterId: string; status: string;
  patient: { id: string; name: string; sex: string; age: number | null; uhid: string; linked: boolean };
  allergies: { id: string; substance: string; severity: string | null }[];
  vitals: { sbp: number | null; dbp: number | null; hr: number | null; tempC: number | null; spo2: number | null } | null;
  notes: { id: string; content: { text?: string } }[];
  diagnoses: { id: string; diagnosis: string }[];
  prescription: { id: string }[];
  pastVisits: { id: string; at: string; diagnoses: string[]; medicines: PastMedicine[] }[];
  shared: SharedRecordData | null; canRepeat: boolean; consent: "SHARED" | "REQUESTED" | "NONE" | "NOT_LINKED"; followUpOn: string | null;
}

export function VisitScreen({ encounterId }: { encounterId: string }) {
  const { t } = useClinicT();
  const { d } = useSharedDict();
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [vit, setVit] = useState({ bp: "", hr: "", tempC: "", spo2: "" });
  const [note, setNote] = useState("");
  const [dx, setDx] = useState("");
  const [code, setCode] = useState<{ codeId: string; sentTo: string } | null>(null);
  const [codeIn, setCodeIn] = useState("");
  const [fuDays, setFuDays] = useState("");
  const [finished, setFinished] = useState(false);

  const load = useCallback(() => api<View>(`/api/clinic/visits/${encounterId}`).then((x) => { setV(x); setFinished(x.status === "DISCHARGED" || x.status === "CLOSED"); }).catch((x) => setErr((x as Error).message)), [encounterId]);
  useEffect(() => { void load(); }, [load]);

  async function run(fn: () => Promise<unknown>, okText?: string) {
    setErr(null); setOk(null);
    try { await fn(); if (okText) setOk(okText); await load(); } catch (x) { setErr((x as Error).message || t("common.error")); }
  }

  async function saveClinical() {
    const [sbp, dbp] = vit.bp.split("/").map((n) => Number(n.trim()));
    const vitals = {
      ...(sbp && dbp ? { sbp, dbp } : {}), ...(vit.hr ? { hr: Number(vit.hr) } : {}), ...(vit.tempC ? { tempC: Number(vit.tempC) } : {}), ...(vit.spo2 ? { spo2: Number(vit.spo2) } : {}),
    };
    await run(() => api(`/api/clinic/visits/${encounterId}`, {
      method: "PATCH",
      body: { ...(Object.keys(vitals).length ? { vitals } : {}), ...(note.trim() ? { note: note.trim() } : {}), ...(dx.trim() ? { diagnoses: dx.split(";").map((d) => d.trim()).filter(Boolean) } : {}) },
    }).then(() => { setNote(""); setDx(""); setVit({ bp: "", hr: "", tempC: "", spo2: "" }); }), t("visit.saved"));
  }

  if (!v) return err ? <Note tone="error">{err}</Note> : <p>{t("common.loading")}</p>;
  const lastV = v.vitals;

  return (
    <div className="flex flex-col gap-4">
      <Link href="/clinic" className="min-h-10 self-start py-2 text-[13px] text-text-secondary underline underline-offset-4 hover:text-cyan">{t("common.back")}</Link>
      <section className="aarogya-rise flex flex-col gap-3 rounded-[20px] border border-hairline bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <h1 className={TITLE} data-testid="visit-patient">{v.patient.name}</h1>
          <p className="mt-1 text-[13px] text-text-secondary">{v.patient.age ?? "?"} · {v.patient.sex} · {v.patient.uhid}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[14px]">
          <strong className="text-[13px] font-medium text-text-secondary">{t("visit.allergies")}:</strong> {v.allergies.length ? v.allergies.map((a) => <Pill key={a.id} tone="bad" dot={false}>{a.substance}</Pill>) : <span className="text-[13px]">{t("visit.noAllergies")}</span>}
        </div>
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-3">
      <div className="flex min-w-0 flex-col gap-4 lg:col-start-3 lg:row-start-1">
      <Panel title={t("visit.shared")}>
        {v.consent === "SHARED" && v.shared ? <div className="max-h-[32rem] overflow-auto" data-testid="shared-record" role="region" aria-label={t("visit.shared")} tabIndex={0}><SharedRecordSections data={v.shared} /></div>
          : <p className="text-text-secondary" data-testid="no-share">{v.consent === "NOT_LINKED" ? t("visit.notLinked") : t("visit.noShare")}</p>}
        {v.consent === "REQUESTED" ? <p className="mt-2 text-[14px]">{t("visit.requested")}</p> : null}
        {v.consent === "NONE" || v.consent === "REQUESTED" ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {v.consent === "NONE" ? <Btn tone="plain" onClick={() => void run(() => api("/api/clinic/consent/ask", { body: { patientId: v.patient.id } }))}>{t("visit.askApp")}</Btn> : null}
            <Btn tone="plain" onClick={() => void run(async () => { const r = await api<{ code: { codeId: string; sentTo: string } | null }>("/api/clinic/consent/ask", { body: { patientId: v.patient.id, byCode: true } }); setCode(r.code); })}>{t("visit.sendCode")}</Btn>
          </div>
        ) : null}
        {code ? (
          <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api("/api/clinic/consent/code", { body: { codeId: code.codeId, code: codeIn } }).then(() => setCode(null))); }}>
            <Field label={`${t("visit.enterCode")} (${code.sentTo})`}><TextIn name="consentCode" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={codeIn} onChange={(e) => setCodeIn(e.target.value)} /></Field>
            <Btn type="submit">{t("visit.confirm")}</Btn>
          </form>
        ) : null}
      </Panel>

      {v.pastVisits.length ? (
        <Panel title={t("visit.past")}>
          <ul className="flex flex-col gap-2 text-[14px]">
            {v.pastVisits.map((p) => (
              <li key={p.id}><strong>{new Date(p.at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}</strong> · {p.diagnoses.join(", ")}<br />{p.medicines.map((m) => pastMedicine(d, m)).join("; ")}</li>
            ))}
          </ul>
        </Panel>
      ) : null}
      </div>

      <div className="flex min-w-0 flex-col gap-4 lg:col-span-2 lg:col-start-1 lg:row-start-1">
      {lastV ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label={t("visit.vitals")}>
          {([[t("visit.bp"), lastV.sbp && `${lastV.sbp}/${lastV.dbp}`], [t("visit.pulse"), lastV.hr], [t("visit.temp"), lastV.tempC && `${lastV.tempC}°C`], [t("visit.spo2"), lastV.spo2 && `${lastV.spo2}%`]] as [string, string | number | null][]).filter(([, x]) => x).map(([k, x]) => (
            <li key={k} className="rounded-[20px] border border-hairline bg-card p-4"><p className="type-label">{k}</p><p className="mt-1.5 text-[22px] font-semibold leading-tight tabular-nums" dir="ltr">{x}</p></li>
          ))}
        </ul>
      ) : null}
      {!finished ? (
        <Panel title={t("visit.vitals")}>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label={t("visit.bp")}><TextIn name="bp" placeholder="120/80" inputMode="numeric" value={vit.bp} onChange={(e) => setVit({ ...vit, bp: e.target.value })} /></Field>
            <Field label={t("visit.pulse")}><TextIn name="hr" inputMode="numeric" value={vit.hr} onChange={(e) => setVit({ ...vit, hr: e.target.value })} /></Field>
            <Field label={t("visit.temp")}><TextIn name="tempC" inputMode="decimal" value={vit.tempC} onChange={(e) => setVit({ ...vit, tempC: e.target.value })} /></Field>
            <Field label={t("visit.spo2")}><TextIn name="spo2" inputMode="numeric" value={vit.spo2} onChange={(e) => setVit({ ...vit, spo2: e.target.value })} /></Field>
          </div>
          <div className="mt-3 flex flex-col gap-3">
            <Field label={t("visit.note")}><textarea name="note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-2xl border border-hairline-strong bg-card-raised p-3 text-[16px]" /></Field>
            <Field label={t("visit.diagnosis")} hint={v.diagnoses.map((d) => d.diagnosis).join("; ")}><TextIn name="diagnosis" value={dx} onChange={(e) => setDx(e.target.value)} /></Field>
            <Btn tone="plain" onClick={() => void saveClinical()}>{t("visit.save")}</Btn>
          </div>
        </Panel>
      ) : null}

      <RxEditor encounterId={encounterId} canRepeat={v.canRepeat} signed={v.prescription.length > 0} finished={finished} onSigned={() => void load()} />
      <LabOrderPanel encounterId={encounterId} />

      {!finished ? (
        <Panel>
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/api/clinic/visits/${encounterId}/finish`, { body: fuDays ? { followUpInDays: Number(fuDays) } : {} }), t("visit.finished")); }}>
            <Field label={t("visit.followUp")}><TextIn name="followUpDays" inputMode="numeric" value={fuDays} onChange={(e) => setFuDays(e.target.value)} className="w-28" /></Field>
            <Btn type="submit">{t("visit.finish")}</Btn>
          </form>
        </Panel>
      ) : <Note tone="ok">{t("visit.finished")}{v.followUpOn ? ` · ${t("fu.title")}: ${v.followUpOn}` : ""}</Note>}

      <ReceiptPanel encounterId={encounterId} patientId={v.patient.id} linked={v.patient.linked} />
      {err ? <Note tone="error">{err}</Note> : null}
      {ok ? <Note tone="ok">{ok}</Note> : null}
      </div>
      </div>
    </div>
  );
}
