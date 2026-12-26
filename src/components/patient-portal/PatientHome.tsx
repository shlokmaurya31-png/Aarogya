"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { AlertCircle, Bell, CalendarDays, Check, Eye, FileText, FlaskConical, Pill as PillIcon, Receipt, ShieldCheck, Sparkles, Upload } from "lucide-react";
import { IconCircle, KitCard, OutlinedTile, Pill, Quiet, Row, SectionHeader, Tile, pill } from "@/components/kit";
import { api, Note } from "@/components/clinic/ui";
import { usePxT, type PxKey } from "@/lib/patient/pxI18n";
import type { PersonSnapshot } from "@/lib/patient/personSnapshot";
import type { PatientAiMode } from "@/components/ai/PatientRecordAi";
import { SharingChoice } from "./SharingChoice";
import { clock, day, TimelineCard, TrendGrid } from "./RecordCards";
import { rupees, usePatientData } from "./ui";

// The AI panel downloads when it is opened: its text in eleven languages would put this screen over perf:mobile's budget.
const PatientAi = dynamic(() => import("@/components/ai/PatientAi").then((m) => m.PatientAi), { ssr: false });

/**
 * The patient home, in the original dashboard layout (docs/UI_RESTORE_DESIGN.md §6), fed only by the person's own
 * record. A card with nothing recorded says so; a card whose read failed says that instead. There is no health score
 * and no body-systems card: neither has a clinically reviewed basis.
 */
type Section<T> = { status: "OK"; data: T } | { status: "UNAVAILABLE" };
interface HomeData {
  isSelf: boolean;
  patientName: string;
  nextAppointment: Section<{ doctorName: string; department: string | null; scheduledStart: string; statusLabel: string } | null>;
  billing: Section<{ outstandingMinor: number; currency: string; invoiceCount: number }>;
  actionsRequired: string[];
}
interface PersonHome {
  members: { personId: string; name: string; permissions: string[]; categories: string[] }[];
  newForYou: { id: string; title: string; body: string; at: string; href: string }[];
  today: { doseId: string; dueAt: string; medicine: string; forName: string | null }[];
}

const TZ = "Asia/Kolkata";
const greeting = (): PxKey => {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  return h < 12 ? "home.morning" : h < 17 ? "home.afternoon" : "home.evening";
};
const LINKS: [string, PxKey][] = [["/patient/prescriptions", "link.prescriptions"], ["/patient/reminders", "link.reminders"], ["/patient/hospital-records", "link.hospital"], ["/patient/labs", "link.labs"], ["/patient/messages", "link.messages"]];
const more = "text-[13px] font-medium text-cyan underline-offset-2 hover:underline";

export function PatientHome({ accountName }: { accountName: string }) {
  const { t, lang, dir } = usePxT();
  const home = usePatientData<HomeData>("/api/patient/home").state;
  const person = usePatientData<PersonHome>("/api/patient/person/home").state;
  const snap = usePatientData<PersonSnapshot>("/api/patient/person/overview").state;
  const [marked, setMarked] = useState<Record<string, "TAKEN" | "SKIPPED">>({});
  const [err, setErr] = useState<string | null>(null);

  const mark = (doseId: string, to: "TAKEN" | "SKIPPED") => {
    setErr(null);
    return api(`/api/patient/reminders/doses/${doseId}`, { body: { to } }).then(() => setMarked((m) => ({ ...m, [doseId]: to }))).catch((x) => setErr((x as Error).message));
  };
  const seen = (id: string) => { void api(`/api/patient/person/notices/${id}/seen`, { body: {} }).catch(() => undefined); };

  const h = home.status === "ok" ? home.data : null;
  const p = person.status === "ok" ? person.data : null;
  const s = snap.status === "ok" ? snap.data : null;
  // Someone who only looks after another person's hospital record: their own cards don't belong on it.
  const self = h?.isSelf !== false;
  const name = (self ? (s?.details.status === "OK" ? s.details.data.name : accountName) : h?.patientName) || accountName;
  const loading = [home, person, snap].some((x) => x.status === "loading");
  const down = <Note tone="info">{t("home.unavailable")}</Note>;
  /** One section: its data, "can't be shown" if its read failed, nothing while it loads. */
  const show = <T,>(status: string, section: Section<T> | undefined, body: (d: T) => ReactNode): ReactNode =>
    status === "loading" ? null : status === "error" || !section || section.status === "UNAVAILABLE" ? down : body(section.data);
  const family = (p?.members ?? []).filter((m) => m.permissions.includes("VIEW") && m.categories.includes("PRESCRIPTIONS"));

  return (
    <div lang={lang} dir={dir} className="flex flex-col gap-4" data-testid="person-home">
      <SectionHeader eyebrow={t(greeting())} title={t("home.headline", { name })} action={self && family.length ? (
        <ul className="flex flex-wrap gap-2" aria-label={t("home.family")}>
          {family.map((m) => <li key={m.personId}><Link href={`/patient/prescriptions?member=${encodeURIComponent(m.personId)}`} className={`${pill.plain} min-h-11`} data-testid="family-member">{m.name} · {t("link.prescriptions")}</Link></li>)}
        </ul>
      ) : undefined} />
      {loading ? <p role="status" className="text-[13px] text-text-secondary">{t("home.loading")}</p> : null}
      {err ? <Note tone="error">{err}</Note> : null}

      {self ? <AskCard hasRecord={s?.hasRecord ?? false} /> : null}
      {self ? <SharingChoice /> : null}
      {h && h.actionsRequired.length > 0 ? (
        // These sentences are English until the hospital side is translated.
        <div lang="en" dir="ltr"><KitCard className="border-amber/30 bg-amber/5" label="Needs your attention">
          <ul className="flex flex-col gap-2">{h.actionsRequired.map((a) => <li key={a} className="flex items-start gap-2 text-[13px]"><AlertCircle size={15} aria-hidden className="mt-0.5 shrink-0 text-amber" />{a}</li>)}</ul>
        </KitCard></div>
      ) : null}

      {self && !loading ? (
        <>
          <div className="grid items-start gap-4 lg:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
            <section aria-label={t("trend.title")}>
              {show(snap.status, s?.trends, (trends) => <TrendGrid trends={trends} />)}
            </section>
            <TimelineCard max={12} rise={3} action={<Link href="/patient/records" className={more}>{t("tl.all")}</Link>} items={snap.status === "ok" && s?.timeline.status === "OK" ? s.timeline.data : down} />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
            <KitCard label={t("card.details")} rise={2} testId="person-card">
              {show(snap.status, s?.details, (d) => (
                <div className="flex flex-col gap-3">
                  <p className="text-[17px] font-semibold"><bdi>{d.name}</bdi></p>
                  <div className="grid grid-cols-3 gap-2">
                    <Tile name={t("card.age")} value={d.age === null ? "–" : `${d.ageApproximate ? "~" : ""}${d.age}`} />
                    <Tile name={t("card.sex")} value={d.sex === "MALE" || d.sex === "FEMALE" || d.sex === "OTHER" ? t(`sex.${d.sex}`) : "–"} />
                    <Tile name={t("card.blood")} value={d.bloodGroup ? <bdi dir="ltr">{d.bloodGroup}</bdi> : "–"} />
                  </div>
                  {([["card.conditions", d.conditions, "neutral"], ["card.allergies", d.allergies, "bad"]] as const).map(([key, list, tone]) => (
                    <div key={key}>
                      <p className="mb-1.5 text-[12px] text-text-tertiary">{t(key)}</p>
                      {list.length ? <div className="flex flex-wrap gap-1.5">{list.map((c) => <Pill key={c} tone={tone} dot={false}><bdi>{c}</bdi></Pill>)}</div> : <Quiet>{t("card.none")}</Quiet>}
                    </div>
                  ))}
                  <OutlinedTile name={t("card.insurance")}>
                    {s?.insurance.status === "OK" ? (s.insurance.data.length ? s.insurance.data.slice(0, 2).map((c) => <p key={c.id}><bdi>{c.payer}</bdi>{c.memberIdMasked ? <bdi dir="ltr" className="text-text-tertiary"> {c.memberIdMasked}</bdi> : null}</p>) : <Link href="/patient/insurance" className={more}>{t("card.none")}</Link>) : t("home.unavailable")}
                  </OutlinedTile>
                  {d.abhaVerified ? <Pill tone="good">{t("card.abha")} · {t("card.abhaOn")}</Pill> : null}
                </div>
              ))}
            </KitCard>
            <KitCard label={t("home.newForYou")} rise={4}>
              {person.status === "error" ? down : !p?.newForYou.length ? <Quiet>{t("home.nothingNew")}</Quiet> : (
                <ul className="flex flex-col gap-1">
                  {p.newForYou.map((n) => (
                    <li key={n.id}><Link href={n.href} onClick={() => seen(n.id)} className="-mx-2 block min-h-12 rounded-2xl p-2 hover:bg-fill-hover" data-testid="new-card"><Row icon={Bell} title={n.title} detail={n.body} /></Link></li>
                  ))}
                </ul>
              )}
            </KitCard>
            </div>
          </div>

          <KitCard label={t("home.medicines")} rise={5} action={<Link href="/patient/reminders" className={more}>{t("link.reminders")}</Link>}>
            {person.status === "error" ? down : !p?.today.length ? <Quiet>{t("home.noDoses")}</Quiet> : (
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {p.today.map((d) => (
                  <li key={d.doseId} className="flex flex-col gap-3 rounded-2xl bg-fill-muted p-3.5" data-testid="dose">
                    <Row icon={PillIcon} title={<bdi>{d.medicine}</bdi>} detail={`${clock(d.dueAt, lang)}${d.forName ? ` · ${t("home.forMember", { name: d.forName })}` : ""}`} />
                    {marked[d.doseId] ? <span className="flex min-h-11 items-center gap-1.5 text-[13px] font-medium text-emerald"><Check size={14} aria-hidden />{marked[d.doseId] === "TAKEN" ? t("rem.markedTaken") : t("rem.markedSkipped")}</span> : (
                      <span className="flex gap-2">
                        <button type="button" className={`${pill.primary} min-h-11 flex-1`} onClick={() => void mark(d.doseId, "TAKEN")}>{t("rem.taken")}</button>
                        <button type="button" className={`${pill.plain} min-h-11 flex-1 bg-card`} onClick={() => void mark(d.doseId, "SKIPPED")}>{t("rem.skip")}</button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </KitCard>
        </>
      ) : null}

      {!loading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <KitCard label={t("appt.title")} rise={6}>
            {show(home.status, h?.nextAppointment, (a) => a
              ? <Row icon={CalendarDays} title={<bdi>{a.doctorName}</bdi>} detail={<>{a.department ? <><bdi>{a.department}</bdi> · </> : null}{day(a.scheduledStart, lang)}, {clock(a.scheduledStart, lang)}</>} />
              : <div className="flex flex-col items-start gap-3"><Quiet>{t("appt.none")}</Quiet><Link href="/patient/appointments" className={`${pill.plain} min-h-11`}>{t("appt.book")}</Link></div>)}
          </KitCard>
          {self ? (
            <KitCard label={t("labs.title")} rise={7} action={<Link href="/patient/labs" className={more}>{t("labs.open")}</Link>}>
              {show(snap.status, s?.labs, (l) => (
                <div className="flex flex-col gap-3">
                  {l.toBook > 0 ? <Row icon={FlaskConical} tone="warn" title={t("labs.order")} /> : null}
                  {l.bookings.map((b) => <Row key={b.id} icon={FlaskConical} tone={b.reportReady ? "good" : "brand"} title={<bdi>{b.tests.join(", ")}</bdi>} detail={<><bdi>{b.lab}</bdi> · {b.reportReady ? t("labs.ready") : day(b.slotStart, lang)}</>} />)}
                  {!l.toBook && !l.bookings.length ? <Quiet>{t("labs.none")}</Quiet> : null}
                </div>
              ))}
            </KitCard>
          ) : null}
          <KitCard label={t("bills.title")} rise={8}>
            {show(home.status, h?.billing, (b) => b.outstandingMinor > 0
              ? <Link href="/patient/billing" className="block rounded-2xl hover:bg-fill-hover"><Row icon={Receipt} tone="warn" title={t("bills.due", { amount: rupees(b.outstandingMinor) })} /></Link>
              : <Quiet>{t("bills.none")}</Quiet>)}
          </KitCard>
          {self ? (
            <KitCard label={t("privacy.title")} rise={9} action={<Link href="/patient/family" className={more}>{t("privacy.manage")}</Link>}>
              {show(snap.status, s?.access, (a) => a.length === 0 ? <Row icon={ShieldCheck} tone="good" title={t("privacy.none")} />
                : <ul className="flex flex-col gap-3">{a.map((e) => <li key={e.id}><Row icon={Eye} tone="neutral" title={<bdi>{e.who}</bdi>} detail={<>{e.facility ? <><bdi>{e.facility}</bdi> · </> : null}{day(e.at, lang)}</>} /></li>)}</ul>)}
            </KitCard>
          ) : null}
        </div>
      ) : null}

      {self ? (
        <nav aria-label={t("home.links")}>
          <ul className="flex flex-wrap gap-2">
            {LINKS.map(([href, key]) => <li key={href}><Link href={href} className={`${pill.plain} min-h-11`}>{t(key)}</Link></li>)}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}

/** The original's full-width assistant card. The assistant is the real one: consent, citations, not a diagnosis. */
function AskCard({ hasRecord }: { hasRecord: boolean }) {
  const { t } = usePxT();
  const [mode, setMode] = useState<PatientAiMode | null>(null);
  const chips: [PatientAiMode, PxKey][] = [["PATIENT_QA", "ask.open"], ["HEALTH_TIMELINE", "ask.timeline"], ["PREVISIT_QUESTIONS", "ask.visit"]];
  return (
    <section aria-label={t("ask.title")} className="aarogya-rise rounded-[20px] border border-cyan/25 bg-gradient-to-br from-cyan/10 via-card to-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <IconCircle icon={Sparkles} />
        <div className="min-w-0 flex-1 basis-48">
          <h2 className="text-[15px] font-semibold">{t("ask.title")}</h2>
          <p className="text-[12.5px] text-text-secondary">{t("ask.sub")}</p>
        </div>
        <Link href="/patient/documents" className={`${pill.primary} min-h-11`}><Upload size={14} aria-hidden />{t("ask.upload")}</Link>
      </div>
      {hasRecord ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {chips.map(([m, key]) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={`min-h-11 rounded-full border px-4 text-[13px] transition-colors ${mode === m ? "border-cyan/40 bg-cyan/10 text-cyan" : "border-hairline-strong bg-card text-text-secondary hover:border-cyan/30 hover:text-cyan"}`}>{t(key)}</button>
          ))}
          <Link href="/patient/reports" className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-hairline-strong bg-card px-4 text-[13px] text-text-secondary hover:border-cyan/30 hover:text-cyan"><FileText size={13} aria-hidden />{t("ask.explain")}</Link>
        </div>
      ) : null}
      {mode ? <div className="mt-4"><PatientAi key={mode} modes={[mode]} /></div> : null}
      <p className="mt-3 text-[12px] text-text-tertiary">{t("ask.safety")}</p>
    </section>
  );
}
