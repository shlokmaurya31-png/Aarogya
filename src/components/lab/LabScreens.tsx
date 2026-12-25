"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";
import { useLanguageStore } from "@/store/useLanguageStore";
import { useLabT, type LabKey } from "@/lib/lab/i18n";
import { api, Btn, Field, Note, Panel, Pick, TextIn, rupees } from "@/components/clinic/ui";
import { BenchExtras, CentresPanel } from "./LabPilot";

/**
 * Labs — the lab's screens (docs/LAB_DESIGN.md §10): phone-first like the clinic's (48px targets, 16px text, no images),
 * in the app language (11; Urdu right to left). Four tabs: the work (orders waiting, samples in the lab), today's home
 * visits, tests and team, and the dashboard. Every number the lab sees about a patient is demographics and tests only.
 */

function useDocLang() {
  const { lang, dir } = useLabT();
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    return () => { document.documentElement.lang = "en"; document.documentElement.dir = "ltr"; };
  }, [lang, dir]);
}

export function LanguagePick() {
  const { t } = useLabT();
  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  return (
    <select aria-label={t("shell.language")} value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)} className="min-h-10 rounded-md border border-hairline bg-card px-2 text-[14px]">
      {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.nativeLabel}</option>)}
    </select>
  );
}

export function LabShell({ children, userName, labName }: { children: ReactNode; userName: string; labName: string }) {
  const { t, lang, dir } = useLabT();
  const path = usePathname();
  useDocLang();
  const tabs: [string, LabKey][] = [["/lab", "nav.work"], ["/lab/visits", "nav.visits"], ["/lab/settings", "nav.settings"], ["/lab/dashboard", "nav.dashboard"]];
  return (
    <div lang={lang} dir={dir} className="min-h-dvh bg-[#f6f7f6] pb-20 text-text-primary sm:pb-0">
      <header className="sticky top-0 z-10 border-b border-hairline bg-card">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 px-3 py-2">
          <span className="font-semibold">{t("shell.lab")}</span>
          <span className="truncate text-[14px] text-text-secondary">{labName}</span>
          <span className="ms-auto hidden text-[13px] text-text-secondary sm:inline">{userName}</span>
          <LanguagePick />
        </div>
        <nav aria-label={t("shell.lab")} className="fixed inset-x-0 bottom-0 border-t border-hairline bg-card sm:static sm:border-t-0">
          <ul className="mx-auto flex max-w-4xl">
            {tabs.map(([href, key]) => {
              const on = href === "/lab" ? path === "/lab" || path.startsWith("/lab/accession") : path.startsWith(href);
              return (
                <li key={href} className="flex-1">
                  <Link href={href} aria-current={on ? "page" : undefined} className={`flex min-h-14 items-center justify-center px-2 text-center text-[14px] sm:min-h-11 ${on ? "font-semibold text-[#0b5c4b] underline underline-offset-4" : "text-text-secondary"}`}>
                    {t(key)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>
      <main id="main" className="mx-auto max-w-4xl p-3">{children}</main>
    </div>
  );
}

// ── Set-up ──────────────────────────────────────────────────────────────────

export function LabSetupForm() {
  const { t, lang, dir } = useLabT();
  const router = useRouter();
  useDocLang();
  const [f, setF] = useState({ name: "", address: "", city: "New Delhi", pincode: "", phone: "", nabl: "", home: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await api("/api/lab/setup", {
        body: {
          name: f.name, addressLines: f.address.split(/\n|,\s*/).map((x) => x.trim()).filter(Boolean).slice(0, 3), city: f.city, pincode: f.pincode,
          ...(f.phone.trim() ? { phone: f.phone.trim() } : {}), ...(f.nabl.trim() ? { nablNumber: f.nabl.trim().toUpperCase() } : {}),
          homePincodes: f.home.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean),
        },
      });
      router.push("/lab");
      router.refresh();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  }
  return (
    <main id="main" lang={lang} dir={dir} className="mx-auto max-w-xl p-3">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h1 className="text-[20px] font-semibold">{t("setup.title")}</h1>
        <LanguagePick />
      </div>
      <p className="mb-3 text-[14px] text-text-secondary">{t("setup.lead")}</p>
      <form onSubmit={submit} className="flex flex-col gap-3" data-testid="lab-setup">
        <Field label={t("setup.name")}><TextIn required name="name" value={f.name} onChange={set("name")} /></Field>
        <Field label={t("setup.address")}><textarea required name="address" value={f.address} onChange={set("address")} rows={2} className="min-h-12 w-full rounded-lg border border-hairline bg-card px-3 py-2 text-[16px]" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("setup.city")}><TextIn required name="city" value={f.city} onChange={set("city")} /></Field>
          <Field label={t("setup.pincode")}><TextIn required name="pincode" inputMode="numeric" pattern="\d{6}" value={f.pincode} onChange={set("pincode")} /></Field>
        </div>
        <Field label={t("setup.phone")}><TextIn name="phone" type="tel" value={f.phone} onChange={set("phone")} /></Field>
        <Field label={t("setup.nabl")}><TextIn name="nabl" value={f.nabl} onChange={set("nabl")} /></Field>
        <Field label={t("setup.homePincodes")}><TextIn name="homePincodes" inputMode="numeric" value={f.home} onChange={set("home")} /></Field>
        {err ? <Note tone="error">{err}</Note> : null}
        <Btn type="submit" disabled={busy}>{t("setup.submit")}</Btn>
      </form>
    </main>
  );
}

// ── Work: the inbox and the samples in the lab ──────────────────────────────

interface Inbox {
  requisitions: { id: string; name: string; age: number | null; sex: string; clinic: string; doctor: string; tests: string[] }[];
  bookings: { id: string; name: string; age: number | null; sex: string; slotStart: string; homeCollection: boolean; pincode: string | null; tests: string[]; orderedBy: { doctor: string; clinic: string } | null }[];
}
interface Worklist { accessions: { id: string; code: string; status: string; critical: boolean; callNeeded: boolean; name: string; age: number | null; sex: string; tests: { name: string; status: string }[] }[] }

const when = (iso: string, lang: string) => new Date(iso).toLocaleString(lang === "ur" ? "ur-IN" : `${lang}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function LabWork() {
  const { t, lang } = useLabT();
  const router = useRouter();
  const [inbox, setInbox] = useState<Inbox | null>(null);
  const [work, setWork] = useState<Worklist | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    api<Inbox>("/api/lab/inbox").then(setInbox).catch((x) => setErr(x.message));
    api<Worklist>("/api/lab/worklist").then(setWork).catch((x) => setErr(x.message));
  }, []);
  useEffect(load, [load]);
  async function act(url: string, body: unknown = {}) {
    setErr(null);
    try {
      const r = await api<{ accessionId?: string }>(url, { body });
      if (r.accessionId) router.push(`/lab/accession/${r.accessionId}`); else load();
    } catch (x) { setErr((x as Error).message); }
  }
  const who = (x: { name: string; age: number | null; sex: string }) => `${x.name}${x.age !== null ? `, ${x.age}` : ""}${x.sex ? ` ${x.sex.charAt(0)}` : ""}`;
  return (
    <div className="flex flex-col gap-3">
      {err ? <Note tone="error">{err}</Note> : null}
      {/* A full load: the receipt page is the only lab page allowed the camera (its own Permissions-Policy). */}
      <a href="/lab/receive" className="inline-flex min-h-12 w-fit items-center rounded-lg border border-hairline bg-card px-4 font-medium" data-testid="lab-receive-link">{t("nav.receive")}</a>
      <Panel title={t("work.inbox")}>
        {inbox && !inbox.requisitions.length && !inbox.bookings.length ? <p className="text-[14px] text-text-secondary">{t("work.empty")}</p> : null}
        <ul className="flex flex-col divide-y divide-hairline">
          {inbox?.requisitions.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="lab-requisition">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{who(r)}</p>
                <p className="text-[13px] text-text-secondary">{t("work.fromDoctor", { doctor: r.doctor, clinic: r.clinic })}</p>
                <p className="text-[13px]">{r.tests.join(", ")}</p>
              </div>
              <Btn onClick={() => void act(`/api/lab/requisitions/${r.id}/accept`)}>{t("work.accept")}</Btn>
              <Btn tone="plain" onClick={() => void act(`/api/lab/requisitions/${r.id}/decline`, { reason: "OTHER" })}>{t("work.decline")}</Btn>
            </li>
          ))}
          {inbox?.bookings.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="lab-booking">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{who(b)}</p>
                <p className="text-[13px] text-text-secondary">{b.orderedBy ? t("work.fromDoctor", b.orderedBy) : t("work.selfBooked")} · {when(b.slotStart, lang)} · {b.homeCollection ? `${t("work.home")} ${b.pincode ?? ""}` : t("work.atLab")}</p>
                <p className="text-[13px]">{b.tests.join(", ")}</p>
              </div>
              <Btn onClick={() => void act(`/api/lab/bookings/${b.id}/accept`)}>{t("work.accept")}</Btn>
              <Btn tone="plain" onClick={() => void act(`/api/lab/bookings/${b.id}/decline`, { reason: "OTHER" })}>{t("work.decline")}</Btn>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title={t("work.today")}>
        {work && !work.accessions.length ? <p className="text-[14px] text-text-secondary">{t("work.noneOpen")}</p> : null}
        <ul className="flex flex-col divide-y divide-hairline">
          {work?.accessions.map((a) => (
            <li key={a.id} className="py-2" data-testid="lab-accession">
              <Link href={`/lab/accession/${a.id}`} className="flex min-h-12 flex-wrap items-center gap-2">
                <span className="font-medium">{who(a)}</span>
                <span className="text-[13px] text-text-secondary">{a.code} · {t(`status.${a.status}` as LabKey)}</span>
                {a.callNeeded ? <span className="rounded bg-red-100 px-2 py-0.5 text-[13px] font-semibold text-red-800">{t("work.callNeeded")}</span> : a.critical ? <span className="rounded bg-red-50 px-2 py-0.5 text-[13px] text-red-800">{t("acc.critical")}</span> : null}
                <span className="w-full text-[13px]">{a.tests.map((x) => x.name).join(", ")}</span>
              </Link>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

// ── The bench: one accession ────────────────────────────────────────────────

interface AccessionView {
  id: string; code: string; status: string; critical: boolean; documentId: string | null; amendments: number; collectionFacilityId: string | null;
  patient: { name: string; age: number | null; sex: string };
  tests: { orderId: string; name: string; status: string; unit: string | null; specimens: { status: string }[]; result: { value: string; referenceRange: string | null; abnormalFlag: string | null; isCritical: boolean; status: string } | null; superseded: { id: string; value: string; version: number }[] }[];
}

export function AccessionScreen({ id, pathologist }: { id: string; pathologist: boolean }) {
  const { t } = useLabT();
  const [a, setA] = useState<AccessionView | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<AccessionView>(`/api/lab/accessions/${id}`).then((v) => { setA(v); setValues(Object.fromEntries(v.tests.map((x) => [x.orderId, x.result?.value ?? ""]))); }).catch((x) => setMsg({ tone: "error", text: x.message })), [id]);
  useEffect(() => { void load(); }, [load]);
  async function step(path: string, body: unknown = {}, ok?: string, open?: (r: Record<string, unknown>) => void) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api<Record<string, unknown>>(`/api/lab/accessions/${id}/${path}`, { body });
      if (ok) setMsg({ tone: "ok", text: ok });
      open?.(r);
      await load();
    } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
    setBusy(false);
  }
  async function print() {
    const r = await api<{ downloadUrl: string }>(`/api/lab/accessions/${id}/pdf`).catch((x) => { setMsg({ tone: "error", text: x.message }); return null; });
    if (r) window.open(r.downloadUrl, "_blank", "noopener");
  }
  if (!a) return msg ? <Note tone="error">{msg.text}</Note> : null;
  const pending = a.tests.some((x) => x.specimens.some((s) => s.status === "COLLECTION_PENDING"));
  const toReceive = a.tests.some((x) => x.specimens.some((s) => s.status === "COLLECTED"));
  const canEnter = a.status === "OPEN" && a.tests.every((x) => x.status === "IN_PROGRESS" || x.result);
  const allEntered = a.tests.every((x) => x.result);
  return (
    <div className="flex flex-col gap-3" data-testid="lab-bench">
      <Panel title={`${a.patient.name}${a.patient.age !== null ? `, ${a.patient.age}` : ""} ${a.patient.sex.charAt(0)}`}>
        <p className="text-[14px] text-text-secondary">{t("acc.code")}: <span data-testid="acc-code">{a.code}</span> · {t(`status.${a.status}` as LabKey)}</p>
        {a.critical ? <p className="mt-2 rounded bg-red-100 px-2 py-1 text-[14px] font-semibold text-red-800" data-testid="acc-critical">{t("acc.critical")}</p> : null}
      </Panel>
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
      {a.status === "OPEN" ? (
        <div className="flex flex-wrap gap-2">
          {pending ? <Btn disabled={busy} onClick={() => void step("collected", {}, t("acc.collected"))} data-testid="acc-collected">{t("acc.collected")}</Btn> : null}
          {toReceive && !a.collectionFacilityId ? <Btn disabled={busy} onClick={() => void step("received", {}, t("acc.received"))} data-testid="acc-received">{t("acc.received")}</Btn> : null}
        </div>
      ) : null}
      <BenchExtras id={a.id} status={a.status} pendingCollection={pending} routed={!!a.collectionFacilityId} amendments={a.amendments} tests={a.tests} pathologist={pathologist} reload={load} />
      {canEnter ? (
        <Panel title={t("acc.enter")}>
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void step("results", { values: a.tests.map((x) => ({ orderId: x.orderId, value: values[x.orderId] ?? "" })).filter((x) => x.value.trim()) }); }}>
            {a.tests.map((x) => (
              <Field key={x.orderId} label={t("acc.value", { test: x.name })} hint={[x.unit, x.result?.referenceRange].filter(Boolean).join(" · ") || undefined}>
                <TextIn inputMode="decimal" value={values[x.orderId] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [x.orderId]: e.target.value }))} data-testid="acc-value" />
              </Field>
            ))}
            <Btn type="submit" tone="plain" disabled={busy} data-testid="acc-save">{t("acc.save")}</Btn>
          </form>
        </Panel>
      ) : null}
      {a.tests.some((x) => x.result) ? (
        <Panel title={t("order.results")}>
          <table className="w-full text-[14px]">
            <tbody>
              {a.tests.map((x) => (
                <tr key={x.orderId} className="border-b border-hairline last:border-0">
                  <th scope="row" className="py-2 text-start font-normal">{x.name}</th>
                  <td className={`py-2 ${x.result?.isCritical ? "font-semibold text-red-800" : ""}`}>
                    {x.result ? `${x.result.value} ${x.unit ?? ""}` : "—"}
                    {x.result?.status === "AMENDED" ? <span className="ms-2 rounded bg-amber-100 px-1.5 text-[12px] font-semibold text-amber-900">{t("acc.amended")}</span> : null}
                    {x.superseded.map((p) => <span key={p.id} className="block text-[13px] font-normal text-text-secondary line-through decoration-1" data-testid="acc-superseded">{t("acc.superseded", { value: `${p.value} ${x.unit ?? ""}`.trim() })}</span>)}
                  </td>
                  <td className="py-2 text-text-secondary">{x.result?.referenceRange ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ) : null}
      {a.status === "OPEN" && allEntered && pathologist ? <Btn disabled={busy} onClick={() => void step("release", {}, t("acc.released"))} data-testid="acc-release">{t("acc.release")}</Btn> : null}
      {a.status === "RELEASED" ? <Btn tone="plain" onClick={() => void print()} data-testid="acc-print">{t("acc.print")}</Btn> : null}
      {a.status === "RELEASED" && a.critical ? (
        <Panel title={t("acc.call")}>
          <div className="flex flex-wrap gap-2">
            <Btn tone="danger" disabled={busy} onClick={() => void step("critical-call", { party: "DOCTOR", outcome: "REACHED" }, t("acc.callSaved"))} data-testid="acc-call-doctor">{t("acc.callDoctor")} · {t("acc.reached")}</Btn>
            <Btn tone="plain" disabled={busy} onClick={() => void step("critical-call", { party: "PATIENT", outcome: "REACHED" }, t("acc.callSaved"))}>{t("acc.callPatient")} · {t("acc.reached")}</Btn>
            <Btn tone="plain" disabled={busy} onClick={() => void step("critical-call", { party: "DOCTOR", outcome: "NOT_REACHED" }, t("acc.callSaved"))}>{t("acc.callDoctor")} · {t("acc.notReached")}</Btn>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

// ── Today's home visits (the phlebotomist) ──────────────────────────────────

interface Visits { visits: { bookingId: string; accessionId: string | null; slotStart: string; name: string; pincode: string | null; address: string | null; tests: string[] }[] }
const REASONS = ["NOT_AT_HOME", "REFUSED", "UNWELL", "ADDRESS_NOT_FOUND", "OTHER"] as const;

export function HomeVisits() {
  const { t, lang } = useLabT();
  const [v, setV] = useState<Visits | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reason, setReason] = useState<Record<string, string>>({});
  const load = useCallback(() => api<Visits>("/api/lab/collections").then(setV).catch((x) => setErr(x.message)), []);
  useEffect(() => { void load(); }, [load]);
  async function go(url: string, body: unknown = {}) {
    setErr(null);
    try { await api(url, { body }); await load(); } catch (x) { setErr((x as Error).message); }
  }
  return (
    <Panel title={t("visits.title")}>
      {err ? <Note tone="error">{err}</Note> : null}
      {v && !v.visits.length ? <p className="text-[14px] text-text-secondary">{t("visits.empty")}</p> : null}
      <ul className="flex flex-col divide-y divide-hairline">
        {v?.visits.map((x) => (
          <li key={x.bookingId} className="flex flex-col gap-2 py-3" data-testid="home-visit">
            <p className="font-medium">{when(x.slotStart, lang)} · {x.name}</p>
            <p className="text-[14px]">{x.address} {x.pincode}</p>
            <p className="text-[13px] text-text-secondary">{x.tests.join(", ")}</p>
            <div className="flex flex-wrap items-end gap-2">
              {x.accessionId ? <Btn onClick={() => void go(`/api/lab/accessions/${x.accessionId}/collected`)} data-testid="visit-collected">{t("visits.collected")}</Btn> : null}
              <Field label={t("visits.reason")} className="min-w-[10rem]">
                <Pick value={reason[x.bookingId] ?? "NOT_AT_HOME"} onChange={(e) => setReason((r) => ({ ...r, [x.bookingId]: e.target.value }))}>
                  {REASONS.map((r) => <option key={r} value={r}>{t(`reason.${r}` as LabKey)}</option>)}
                </Pick>
              </Field>
              <Btn tone="plain" onClick={() => void go(`/api/lab/bookings/${x.bookingId}/not-collected`, { reason: reason[x.bookingId] ?? "NOT_AT_HOME" })}>{t("visits.notCollected")}</Btn>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

// ── Tests & team ────────────────────────────────────────────────────────────

interface Catalogue { tests: { id: string; name: string; specimenType: string | null; priceMinor: number | null; active: boolean }[] }
interface Team { team: { membershipId: string; name: string; role: string; admin: boolean }[] }

export function LabSettingsScreen({ admin }: { admin: boolean }) {
  const { t } = useLabT();
  const [cat, setCat] = useState<Catalogue | null>(null);
  const [team, setTeam] = useState<Team | null>(null);
  const [price, setPrice] = useState<Record<string, string>>({});
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const load = useCallback(() => {
    api<Catalogue>("/api/lab/catalogue").then((c) => { setCat(c); setPrice(Object.fromEntries(c.tests.map((x) => [x.id, String((x.priceMinor ?? 0) / 100)]))); }).catch((x) => setMsg({ tone: "error", text: x.message }));
    api<Team>("/api/lab/team").then(setTeam).catch(() => undefined);
  }, []);
  useEffect(load, [load]);
  async function save(id: string, body: unknown) {
    setMsg(null);
    try { await api(`/api/lab/catalogue/${id}`, { method: "PATCH", body }); setMsg({ tone: "ok", text: t("set.saved") }); load(); } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
  }
  async function add(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try { await api("/api/lab/team", { body: { email } }); setEmail(""); setMsg({ tone: "ok", text: t("set.saved") }); load(); } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
  }
  return (
    <div className="flex flex-col gap-3">
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
      <Panel title={t("set.tests")}>
        <ul className="flex flex-col divide-y divide-hairline">
          {cat?.tests.map((x) => (
            <li key={x.id} className="flex flex-wrap items-end gap-2 py-2">
              <span className="min-w-[10rem] flex-1">{x.name}</span>
              {admin ? (
                <>
                  <Field label={t("set.price")} className="w-28"><TextIn inputMode="decimal" value={price[x.id] ?? ""} onChange={(e) => setPrice((p) => ({ ...p, [x.id]: e.target.value }))} /></Field>
                  <Btn tone="plain" onClick={() => void save(x.id, { priceMinor: Math.round(Number(price[x.id] || 0) * 100) })}>{t("set.save")}</Btn>
                  <label className="flex min-h-12 items-center gap-2 text-[14px]"><input type="checkbox" className="h-5 w-5" checked={x.active} onChange={(e) => void save(x.id, { active: e.target.checked })} />{t("set.offered")}</label>
                </>
              ) : <span className="text-[14px]">{x.priceMinor !== null ? rupees(x.priceMinor) : ""}</span>}
            </li>
          ))}
        </ul>
      </Panel>
      <Panel title={t("set.team")}>
        <ul className="mb-3 flex flex-col gap-1 text-[14px]">{team?.team.map((m) => <li key={m.membershipId}>{m.name} · {m.role.replace("_", " ").toLowerCase()}</li>)}</ul>
        {admin ? (
          <form onSubmit={add} className="flex flex-wrap items-end gap-2">
            <Field label={t("set.addEmail")} className="min-w-[14rem] flex-1"><TextIn type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Btn type="submit">{t("set.add")}</Btn>
          </form>
        ) : null}
      </Panel>
      <CentresPanel admin={admin} />
    </div>
  );
}

// ── Dashboard ───────────────────────────────────────────────────────────────

interface Dash { orders: { total: number; doctor: number; booking: number }; byClinic: { clinic: string; orders: number }[]; turnaroundHours: { median: number } | null; critical: { total: number; calledOnTime: number }; valueMinor: number }

export function LabDashboardScreen() {
  const { t } = useLabT();
  const [d, setD] = useState<Dash | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<Dash>("/api/lab/dashboard").then(setD).catch((x) => setErr(x.message)); }, []);
  if (err) return <Note tone="error">{err}</Note>;
  if (!d) return null;
  const tile = (label: string, value: string) => (
    <div className="rounded-xl border border-hairline bg-card p-3"><p className="text-[13px] text-text-secondary">{label}</p><p className="text-[22px] font-semibold">{value}</p></div>
  );
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-[18px] font-semibold">{t("dash.title")}</h1>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {tile(t("dash.orders"), String(d.orders.total))}
        {tile(t("dash.doctor"), String(d.orders.doctor))}
        {tile(t("dash.booking"), String(d.orders.booking))}
        {tile(t("dash.value"), rupees(d.valueMinor))}
        {tile(t("dash.tat"), d.turnaroundHours ? String(d.turnaroundHours.median) : "—")}
        {tile(t("dash.critical"), `${d.critical.calledOnTime} / ${d.critical.total}`)}
      </div>
      <Panel title={t("dash.byClinic")}>
        <ul className="text-[14px]">{d.byClinic.map((c) => <li key={c.clinic} className="flex justify-between py-1"><span>{c.clinic}</span><span>{c.orders}</span></li>)}</ul>
      </Panel>
    </div>
  );
}
