"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { usePxT, type PxKey } from "@/lib/patient/pxI18n";
import { api, Btn, Field, Note, Panel, Pick, TextIn } from "@/components/clinic/ui";
import { KeepOffline, SavedRxList, type OfflineRxVisit } from "./OfflineRx";
import { offlineRxStore, SELF, type SavedRx } from "@/lib/patient/offlineRx";

/**
 * Patient experience (docs/PATIENT_EXPERIENCE_DESIGN.md): the home's "New for you", "Today" and family; every
 * prescription; medicine reminders (opt-in); records pulled from other hospitals through ABDM. Phone first, in the
 * app language (Urdu right to left). A medicine's name is never translated.
 */
const TZ = "Asia/Kolkata";
const clock = (iso: string, lang: string) => new Date(iso).toLocaleTimeString(lang, { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const date = (iso: string, lang: string) => new Date(iso).toLocaleDateString(lang, { timeZone: TZ, day: "numeric", month: "short", year: "numeric" });
const msg = (x: unknown) => (x as Error).message;

interface Member { personId: string; name: string; permissions: string[]; categories: string[] }
interface Home { name: string; members: Member[]; newForYou: { id: string; kind: string; title: string; body: string; at: string; href: string }[]; today: { doseId: string; dueAt: string; medicine: string; forName: string | null }[] }

/** Above the existing home: what's new, today's doses, and the way to everything else. */
export function PersonHomeCards() {
  const { t, lang, dir } = usePxT();
  const [h, setH] = useState<Home | null>(null);
  const [marked, setMarked] = useState<Record<string, "TAKEN" | "SKIPPED">>({});
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api<Home>("/api/patient/person/home").then(setH).catch((x) => setErr(msg(x))), []);
  useEffect(() => { void load(); }, [load]);
  const mark = (doseId: string, to: "TAKEN" | "SKIPPED") => api(`/api/patient/reminders/doses/${doseId}`, { body: { to } }).then(() => setMarked((m) => ({ ...m, [doseId]: to }))).catch((x) => setErr(msg(x)));
  const seen = (id: string) => { void api(`/api/patient/person/notices/${id}/seen`, { body: {} }).catch(() => undefined); };
  const family = (h?.members ?? []).filter((m) => m.permissions.includes("VIEW") && m.categories.includes("PRESCRIPTIONS"));
  return (
    <div lang={lang} dir={dir} className="flex flex-col gap-3" data-testid="person-home">
      {err ? <Note tone="error">{err}</Note> : null}
      <Panel title={t("home.newForYou")}>
        {!h ? null : h.newForYou.length === 0 ? <p className="text-text-secondary">{t("home.nothingNew")}</p> : (
          <ul className="flex flex-col gap-2">
            {h.newForYou.map((n) => (
              <li key={n.id}>
                <Link href={n.href} onClick={() => seen(n.id)} className="block min-h-12 rounded-lg border border-hairline p-3 hover:bg-slate-50" data-testid="new-card">
                  <span className="block font-medium">{n.title}</span>
                  <span className="block text-[13px] text-text-secondary">{n.body}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title={t("home.today")}>
        {!h ? null : h.today.length === 0 ? <p className="text-text-secondary">{t("home.noDoses")}</p> : (
          <ul className="flex flex-col gap-2">
            {h.today.map((d) => (
              <li key={d.doseId} className="flex flex-wrap items-center gap-2" data-testid="dose">
                <span className="flex-1"><bdi>{d.medicine}</bdi> · {clock(d.dueAt, lang)}{d.forName ? ` · ${t("home.forMember", { name: d.forName })}` : ""}</span>
                {marked[d.doseId] ? <span className="text-emerald-800">{marked[d.doseId] === "TAKEN" ? t("rem.markedTaken") : t("rem.markedSkipped")}</span> : (
                  <>
                    <Btn onClick={() => void mark(d.doseId, "TAKEN")}>{t("rem.taken")}</Btn>
                    <Btn tone="plain" onClick={() => void mark(d.doseId, "SKIPPED")}>{t("rem.skip")}</Btn>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title={t("home.links")}>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {([["/patient/prescriptions", "link.prescriptions"], ["/patient/reminders", "link.reminders"], ["/patient/hospital-records", "link.hospital"], ["/patient/labs", "link.labs"], ["/patient/messages", "link.messages"]] as [string, PxKey][]).map(([href, key]) => (
            <li key={href}><Link href={href} className="flex min-h-12 items-center rounded-lg border border-hairline px-3 hover:bg-slate-50">{t(key)}</Link></li>
          ))}
        </ul>
        {family.length ? (
          <div className="mt-3">
            <p className="mb-1 text-[13px] text-text-secondary">{t("home.family")}</p>
            <ul className="flex flex-wrap gap-2">
              {family.map((m) => <li key={m.personId}><Link href={`/patient/prescriptions?member=${encodeURIComponent(m.personId)}`} className="flex min-h-12 items-center rounded-lg border border-hairline px-3" data-testid="family-member">{m.name} · {t("link.prescriptions")}</Link></li>)}
            </ul>
          </div>
        ) : null}
      </Panel>
    </div>
  );
}

interface RxLine { orderId: string; name: string; brand: string | null; strength?: string | null; noStrength?: boolean; dose: string; frequency: string; days: number | null; timing: string | null; instructions: string | null; active: boolean }
interface Rx { visitId: string; at: string; facility: string; doctor: string; documentId: string | null; lines: RxLine[] }
interface Reminder { id: string; version: number; medicationOrderId: string | null; times: string[]; channel: string; endsOn: string | null; forSelf: boolean; forName: string; medicine: { name: string; brand: string | null } | null; today: { id: string; dueAt: string; status: string }[] }

const FREQ_KEYS = ["OD", "BD", "TDS", "QID", "HS", "SOS", "STAT", "WEEKLY"];
const TIMING_KEYS = ["AFTER_FOOD", "BEFORE_FOOD", "WITH_FOOD", "EMPTY_STOMACH", "BEDTIME"];

export function PrescriptionsScreen({ member }: { member: string | null }) {
  const { t, lang, dir } = usePxT();
  const [rx, setRx] = useState<Rx[] | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [on, setOn] = useState<Set<string>>(new Set());
  const [channel, setChannel] = useState("APP");
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedRx<OfflineRxVisit[]> | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const q = member ? `?memberPersonId=${encodeURIComponent(member)}` : "";
  const load = useCallback(() => Promise.all([
    api<{ prescriptions: Rx[] }>(`/api/patient/person/prescriptions${q}`),
    api<Home>("/api/patient/person/home"),
    api<{ reminders: Reminder[] }>("/api/patient/reminders"),
  ]).then(([p, h, r]) => {
    setRx(p.prescriptions);
    setMe(h.name);
    setMembers(h.members.filter((m) => m.permissions.includes("VIEW") && m.categories.includes("PRESCRIPTIONS")));
    setOn(new Set(r.reminders.map((x) => x.medicationOrderId ?? "")));
  }).catch(async (x) => {
    // No network: the copy this phone saved, if the person turned that on (clinic pilot (e)).
    const copy = await offlineRxStore()?.load<OfflineRxVisit[]>(member ?? SELF).catch(() => undefined);
    if (copy) setSaved(copy); else setErr(msg(x));
  }), [q, member]);
  useEffect(() => { void load(); }, [load]);
  const pdf = (documentId: string) => api<{ downloadUrl: string }>(`/api/patient/person/prescriptions/${documentId}/pdf${q}`).then((r) => window.open(r.downloadUrl, "_blank", "noopener")).catch((x) => setErr(msg(x)));
  const remind = (orderId: string) => api("/api/patient/reminders", { body: { medicationOrderId: orderId, channel, ...(member ? { memberPersonId: member } : {}) } }).then(load).catch((x) => setErr(msg(x)));
  const words = (l: RxLine) => [l.dose, FREQ_KEYS.includes(l.frequency) ? t(`freq.${l.frequency}` as PxKey) : l.frequency, l.timing && TIMING_KEYS.includes(l.timing) ? t(`timing.${l.timing}` as PxKey) : null, l.days ? t("rx.days", { n: l.days }) : null].filter(Boolean).join(" · ");
  return (
    <div lang={lang} dir={dir} className="mx-auto flex max-w-2xl flex-col gap-3">
      <h1 className="text-[20px] font-semibold">{t("rx.title")}</h1>
      {members.length ? (
        <Field label={t("rx.whose")}>
          <Pick value={member ?? ""} onChange={(e) => { window.location.href = e.target.value ? `/patient/prescriptions?member=${encodeURIComponent(e.target.value)}` : "/patient/prescriptions"; }}>
            <option value="">{t("home.you")}</option>
            {members.map((m) => <option key={m.personId} value={m.personId}>{m.name}</option>)}
          </Pick>
        </Field>
      ) : null}
      <Field label={t("rem.channel")}>
        <Pick value={channel} onChange={(e) => setChannel(e.target.value)}>
          <option value="APP">{t("rem.app")}</option><option value="WHATSAPP">{t("rem.whatsapp")}</option><option value="SMS">{t("rem.sms")}</option>
        </Pick>
      </Field>
      {err ? <Note tone="error">{err}</Note> : null}
      {saved && !rx ? <SavedRxList copy={saved} /> : null}
      {rx && (!member || members.some((m) => m.personId === member)) ? (
        <KeepOffline who={member ?? SELF} label={member ? members.find((m) => m.personId === member)?.name ?? "" : me ?? ""} memberName={member ? members.find((m) => m.personId === member)?.name ?? null : null} prescriptions={rx} />
      ) : null}
      {!rx ? null : rx.length === 0 ? <p className="text-text-secondary">{t("rx.empty")}</p> : rx.map((p) => (
        <Panel key={p.visitId} title={`${p.facility} · ${date(p.at, lang)}`} actions={p.documentId ? <Btn tone="plain" onClick={() => void pdf(p.documentId!)}>{t("rx.pdf")}</Btn> : undefined}>
          <p className="mb-2 text-[13px] text-text-secondary">{p.doctor}</p>
          <ul className="flex flex-col gap-2">
            {p.lines.map((l) => (
              <li key={l.orderId} className="rounded-lg border border-hairline p-2" data-testid="person-rx-line">
                <p className="font-medium" dir="ltr"><bdi>{l.name}</bdi>{l.strength ? ` ${l.strength}` : l.noStrength ? `, ${t("rx.noStrength")}` : ""}{l.brand ? ` (${l.brand})` : ""}</p>
                <p className="text-[14px]">{words(l)}</p>
                {l.instructions ? <p className="text-[13px] text-text-secondary">{l.instructions}</p> : null}
                <div className="mt-2">
                  {!l.active ? <span className="text-text-secondary">{t("rx.stopped")}</span>
                    : on.has(l.orderId) ? <span className="text-emerald-800">{t("rx.reminderOn")}</span>
                    : <Btn tone="plain" onClick={() => void remind(l.orderId)} data-testid="remind-me">{t("rx.remind")}</Btn>}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ))}
    </div>
  );
}

export function RemindersScreen() {
  const { t, lang, dir } = usePxT();
  const [rows, setRows] = useState<Reminder[] | null>(null);
  const [edit, setEdit] = useState<Record<string, string[]>>({});
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => api<{ reminders: Reminder[] }>("/api/patient/reminders").then((r) => { setRows(r.reminders); setEdit({}); }).catch((x) => setErr(msg(x))), []);
  useEffect(() => { void load(); }, [load]);
  const act = (p: Promise<unknown>) => p.then(load).catch((x) => setErr(msg(x)));
  return (
    <div lang={lang} dir={dir} className="mx-auto flex max-w-2xl flex-col gap-3">
      <h1 className="text-[20px] font-semibold">{t("rem.title")}</h1>
      <p className="text-text-secondary">{t("rem.lead")}</p>
      {err ? <Note tone="error">{err}</Note> : null}
      {!rows ? null : rows.length === 0 ? <p className="text-text-secondary">{t("rem.empty")}</p> : rows.map((r) => {
        const times = edit[r.id] ?? r.times;
        return (
          <Panel key={r.id} title={r.medicine?.name ?? ""} actions={<Btn tone="danger" onClick={() => void act(api(`/api/patient/reminders/${r.id}`, { method: "DELETE" }))}>{t("rem.stop")}</Btn>}>
            <p className="text-[13px] text-text-secondary">{r.forSelf ? "" : `${t("home.forMember", { name: r.forName })} · `}{r.channel === "APP" ? t("rem.app") : r.channel === "WHATSAPP" ? t("rem.whatsapp") : t("rem.sms")}{r.endsOn ? ` · ${t("rem.until", { day: date(`${r.endsOn}T12:00:00Z`, lang) })}` : ""}</p>
            <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act(api(`/api/patient/reminders/${r.id}`, { method: "PATCH", body: { times, version: r.version } })); }}>
              {times.map((tm, i) => (
                <Field key={i} label={`${t("rem.times")} ${i + 1}`}>
                  <TextIn type="time" value={tm} onChange={(e) => setEdit((x) => ({ ...x, [r.id]: times.map((y, j) => (j === i ? e.target.value : y)) }))} />
                </Field>
              ))}
              {edit[r.id] ? <Btn type="submit">{t("rem.save")}</Btn> : null}
            </form>
          </Panel>
        );
      })}
    </div>
  );
}

interface Pull { id: string; hipName: string; hiTypes: string[]; from: string; to: string; status: string }
interface ExtRecord { id: string; title: string; hiType: string; hipName: string; recordedAt: string; entries: { display: string; value?: string; unit?: string; text?: string }[] }
const HI_TYPES = ["PRESCRIPTION", "DIAGNOSTIC_REPORT", "DISCHARGE_SUMMARY", "OP_CONSULTATION"];

export function HospitalRecordsScreen() {
  const { t, lang, dir } = usePxT();
  const [d, setD] = useState<{ hospitals: { hipId: string; name: string; city: string }[]; mode: string; pulls: Pull[] } | null>(null);
  const [records, setRecords] = useState<ExtRecord[]>([]);
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ abhaAddress: "", hipId: "", hiTypes: ["PRESCRIPTION", "DIAGNOSTIC_REPORT"], from: `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`, to: today });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => Promise.all([api<NonNullable<typeof d>>("/api/patient/abdm"), api<{ records: ExtRecord[] }>("/api/patient/abdm/records")]).then(([a, r]) => { setD(a); setRecords(r.records); }).catch((x) => setErr(msg(x))), []);
  useEffect(() => { void load(); }, [load]);
  const act = (p: Promise<unknown>) => { setErr(null); return p.then(load).catch((x) => setErr(msg(x))); };
  const hipId = f.hipId || d?.hospitals[0]?.hipId || "";
  async function ask(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    await act(api("/api/patient/abdm", { body: { ...f, hipId } }));
    setBusy(false);
  }
  return (
    <div lang={lang} dir={dir} className="mx-auto flex max-w-2xl flex-col gap-3">
      <h1 className="text-[20px] font-semibold">{t("abdm.title")}</h1>
      <p className="text-text-secondary">{t("abdm.lead")}</p>
      {d?.mode === "mock" ? <Note>{t("abdm.testMode")}</Note> : null}
      {err ? <Note tone="error">{err}</Note> : null}
      <Panel>
        <form onSubmit={ask} className="flex flex-col gap-3">
          <Field label={t("abdm.abha")} hint={t("abdm.abhaHint")}><TextIn name="abhaAddress" required dir="ltr" autoComplete="off" value={f.abhaAddress} onChange={(e) => setF({ ...f, abhaAddress: e.target.value })} /></Field>
          <Field label={t("abdm.hospital")}>
            <Pick name="hipId" value={hipId} onChange={(e) => setF({ ...f, hipId: e.target.value })}>{(d?.hospitals ?? []).map((h) => <option key={h.hipId} value={h.hipId}>{h.name}, {h.city}</option>)}</Pick>
          </Field>
          <fieldset>
            <legend className="mb-1 text-[14px] text-text-secondary">{t("abdm.types")}</legend>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {HI_TYPES.map((h) => (
                <label key={h} className="flex min-h-12 items-center gap-2">
                  <input type="checkbox" className="size-5" checked={f.hiTypes.includes(h)} onChange={() => setF({ ...f, hiTypes: f.hiTypes.includes(h) ? f.hiTypes.filter((x) => x !== h) : [...f.hiTypes, h] })} />
                  {t(`hi.${h}` as PxKey)}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("abdm.from")}><TextIn type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
            <Field label={t("abdm.to")}><TextIn type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          </div>
          <Btn type="submit" disabled={busy || !f.hiTypes.length || !hipId}>{t("abdm.ask")}</Btn>
        </form>
      </Panel>
      {d?.pulls.length ? (
        <Panel title={t("abdm.requests")}>
          <ul className="flex flex-col gap-2">
            {d.pulls.map((p) => (
              <li key={p.id} className="rounded-lg border border-hairline p-2" data-testid="abdm-pull">
                <p className="font-medium">{p.hipName}</p>
                <p className="text-[13px] text-text-secondary">{p.hiTypes.map((h) => t(`hi.${h}` as PxKey)).join(", ")} · {p.from} – {p.to}</p>
                <p className="text-[14px]" data-testid="abdm-status">{t(`abdm.status.${p.status}` as PxKey)}</p>
                {p.status === "REQUESTED" ? (
                  <div className="mt-2">
                    <p className="mb-2 text-[13px]">{t("abdm.approveNote")}</p>
                    <div className="flex flex-wrap gap-2">
                      <Btn onClick={() => void act(api(`/api/patient/abdm/pulls/${p.id}/decision`, { body: { decision: "APPROVE" } }))} data-testid="abdm-approve">{t("abdm.approve")}</Btn>
                      <Btn tone="plain" onClick={() => void act(api(`/api/patient/abdm/pulls/${p.id}/decision`, { body: { decision: "DENY" } }))}>{t("abdm.decline")}</Btn>
                    </div>
                  </div>
                ) : null}
                {p.status === "GRANTED" || p.status === "FETCHED" ? <Btn tone="plain" className="mt-2" onClick={() => void act(api(`/api/patient/abdm/pulls/${p.id}/revoke`, { body: {} }))}>{t("abdm.revoke")}</Btn> : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel title={t("abdm.records")}>
        {records.length === 0 ? <p className="text-text-secondary">{t("abdm.noRecords")}</p> : (
          <ul className="flex flex-col gap-2">
            {records.map((r) => (
              <li key={r.id} className="rounded-lg border border-hairline p-2" data-testid="abdm-record">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">{r.title}</p>
                    <p className="text-[13px] text-text-secondary">{t("abdm.source", { hospital: r.hipName })} · {date(r.recordedAt, lang)}</p>
                  </div>
                  <Btn tone="danger" onClick={() => void act(api(`/api/patient/abdm/records/${r.id}`, { method: "DELETE" }))}>{t("abdm.delete")}</Btn>
                </div>
                <ul className="mt-1 text-[14px]" dir="ltr">
                  {r.entries.map((e, i) => <li key={i}>{e.display}{e.value ? `: ${e.value}${e.unit ? ` ${e.unit}` : ""}` : ""}{e.text ? ` · ${e.text}` : ""}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
