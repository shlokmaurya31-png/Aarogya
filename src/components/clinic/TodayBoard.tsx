"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useClinicT, type ClinicKey } from "@/lib/clinic/i18n";
import { LabAlerts } from "./LabAlerts";
import { Checklist, usePilotState } from "./PilotKit";
import { Pill, SectionHeader, StatCard, type Tone } from "@/components/kit";
import { api, Btn, Field, Note, Panel, Pick, TextIn } from "./ui";

const STATUS_TONE: Record<string, Tone> = { WAITING: "neutral", CALLED: "warn", IN_SERVICE: "brand", COMPLETED: "good" };

interface Token { tokenId: string; label: string; status: string; room: string | null; patientId: string; name: string; sex: string; age: number | null; encounterId: string | null }
interface Hit { id: string; name: string; sex: string; age: number | null; uhid: string; phoneLast4: string | null }

/** What was typed in the search becomes the new patient's name (or mobile, if it's a number) until the user types
 *  their own there: registering a walk-in doesn't ask for the same thing twice. */
// A name has letters; an ID (a few letters and a number, like "AAR-1042") or a phone number is not carried as one.
const nameFrom = (x: string) => (/\p{L}/u.test(x) && !/^\p{L}{0,5}[-\s]?\d+$/u.test(x.trim()) ? x.trim() : "");
const phoneFrom = (x: string) => (/^[+\d\s-]+$/.test(x.trim()) ? x.replace(/\D/g, "").slice(-10) : "");
function carrySearch<T extends { fullName: string; phone: string }>(n: T, before: string, after: string): T {
  return {
    ...n,
    fullName: n.fullName === nameFrom(before) ? nameFrom(after) : n.fullName,
    phone: n.phone === phoneFrom(before) ? phoneFrom(after) : n.phone,
  };
}

export function TodayBoard() {
  const { t, lang } = useClinicT();
  const router = useRouter();
  const pilot = usePilotState();
  const [board, setBoard] = useState<{ waiting: number; seen: number; tokens: Token[] } | null>(null);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; hits: Hit[] }>({ q: "", hits: [] });
  const hits = q.trim().length >= 3 && found.q === q.trim() ? found.hits : [];
  const setHits = (h: Hit[]) => setFound({ q: "", hits: h });
  const [np, setNp] = useState({ fullName: "", sex: "FEMALE", ageYears: "", phone: "" });
  // The new-patient form opens by itself when a search finds no one, and by the doctor's tap; a tap never hides it
  // while a search with no match is showing it.
  const [newOpen, setNewOpen] = useState(false);
  const showNew = newOpen || (q.trim().length >= 3 && found.q === q.trim() && hits.length === 0);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback((background = false) => api<{ waiting: number; seen: number; tokens: Token[] }>("/api/clinic/today", { background }).then(setBoard).catch(() => setMsg({ tone: "error", text: t("common.error") })), [t]);
  useEffect(() => { void load(); const i = setInterval(() => void load(true), 20_000); return () => clearInterval(i); }, [load]);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 3) return;
    const h = setTimeout(() => api<{ patients: Hit[] }>(`/api/clinic/patients?q=${encodeURIComponent(term)}`).then((r) => setFound({ q: term, hits: r.patients })).catch(() => setFound({ q: term, hits: [] })), 250);
    return () => clearTimeout(h);
  }, [q]);

  async function token(body: Record<string, unknown>) {
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ label: string }>("/api/clinic/walk-ins", { body });
      setMsg({ tone: "ok", text: t("today.tokenGiven", { label: r.label }) });
      setQ(""); setHits([]); setNp({ fullName: "", sex: "FEMALE", ageYears: "", phone: "" }); setNewOpen(false);
      await load();
    } catch (x) { setMsg({ tone: "error", text: (x as Error).message || t("common.error") }); }
    setBusy(false);
  }

  async function move(tokenId: string, to: string) {
    try { await api(`/api/clinic/tokens/${tokenId}`, { method: "PATCH", body: { to } }); await load(); } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
  }

  async function start(tokenId: string) {
    try {
      const r = await api<{ encounterId: string }>("/api/clinic/visits", { body: { tokenId } });
      router.push(`/clinic/visit/${r.encounterId}`);
    } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
  }

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title={t("nav.today")} subtitle={new Date().toLocaleDateString(lang === "en" ? "en-IN" : lang, { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" })} />
      <Checklist steps={pilot?.checklist ?? null} />
      <LabAlerts />
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <StatCard label={t("today.waiting")} value={board?.waiting ?? "–"} testId="waiting-count" rise={0} />
        <StatCard label={t("today.seen")} value={board?.seen ?? "–"} rise={1} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
      <Panel title={t("today.newWalkIn")}>
        <Field label={t("today.search")}><TextIn type="search" value={q} onChange={(e) => { const v = e.target.value; setNp((n) => carrySearch(n, q, v)); setQ(v); }} autoComplete="off" /></Field>
        {hits.length ? (
          <ul className="mt-2 divide-y divide-hairline rounded-2xl border border-hairline">
            {hits.map((h) => (
              <li key={h.id} className="flex items-center justify-between gap-2 p-2.5">
                <span>{h.name} · {h.age ?? "?"} · {h.sex.charAt(0)} {h.phoneLast4 ? `· …${h.phoneLast4}` : ""}</span>
                <Btn tone="plain" disabled={busy} onClick={() => void token({ patientId: h.id })}>{t("today.giveToken")}</Btn>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-3">
          <button type="button" aria-expanded={showNew} aria-controls="new-patient" onClick={() => setNewOpen(!showNew)} className="min-h-12 py-3 text-start text-[14px] font-medium text-cyan">{t("today.newPatient")}</button>
          {showNew ? <form id="new-patient" className="grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); void token({ fullName: np.fullName, sex: np.sex, ageYears: Number(np.ageYears), phone: np.phone }); }}>
            <Field label={t("today.fullName")} className="col-span-2"><TextIn name="fullName" required minLength={2} value={np.fullName} onChange={(e) => setNp({ ...np, fullName: e.target.value })} /></Field>
            <Field label={t("today.sex")}>
              <Pick name="sex" value={np.sex} onChange={(e) => setNp({ ...np, sex: e.target.value })}>
                <option value="FEMALE">{t("today.female")}</option><option value="MALE">{t("today.male")}</option><option value="OTHER">{t("today.other")}</option>
              </Pick>
            </Field>
            <Field label={t("today.age")}><TextIn name="ageYears" required inputMode="numeric" value={np.ageYears} onChange={(e) => setNp({ ...np, ageYears: e.target.value })} /></Field>
            <Field label={t("today.mobile")} className="col-span-2"><TextIn name="phone" required inputMode="tel" value={np.phone} onChange={(e) => setNp({ ...np, phone: e.target.value })} /></Field>
            <Btn type="submit" className="col-span-2" disabled={busy}>{t("today.giveToken")}</Btn>
          </form> : null}
        </div>
        {msg ? <div className="mt-3"><Note tone={msg.tone}>{msg.text}</Note></div> : null}
      </Panel>

      <section aria-label={t("nav.today")} className="min-w-0 lg:col-span-2">
        {!board ? <p>{t("common.loading")}</p> : board.tokens.length === 0 ? <Panel><p className="text-text-secondary">{t("today.empty")}</p></Panel> : (
          <ul className="flex flex-col gap-2">
            {board.tokens.map((x) => (
              <li key={x.tokenId} className="flex flex-wrap items-center gap-x-3 gap-y-3 rounded-[20px] border border-hairline bg-card p-4" data-testid="token-row">
                <span className="flex h-11 min-w-14 items-center justify-center rounded-2xl bg-cyan/10 px-2.5 text-[16px] font-semibold tabular-nums text-cyan">{x.label}</span>
                <span className="min-w-40 flex-1 text-[14px] font-medium">{x.name} · {x.age ?? "?"} · {x.sex.charAt(0)}<span className="mt-1 block"><Pill tone={STATUS_TONE[x.status] ?? "neutral"}>{t(`status.${x.status}` as ClinicKey)}{x.room ? ` · ${x.room}` : ""}</Pill></span></span>
                {x.status === "WAITING" || x.status === "CALLED" ? (
                  <span className="flex w-full flex-wrap gap-2 sm:w-auto">
                    <Btn className="flex-auto sm:flex-none" onClick={() => void start(x.tokenId)}>{t("today.start")}</Btn>
                    {x.status === "WAITING" ? <Btn tone="plain" onClick={() => void move(x.tokenId, "CALLED")}>{t("today.call")}</Btn> : null}
                    <Btn tone="plain" onClick={() => void move(x.tokenId, "SKIPPED")}>{t("today.skip")}</Btn>
                  </span>
                ) : null}
                {x.status === "IN_SERVICE" && x.encounterId ? <Btn tone="plain" onClick={() => router.push(`/clinic/visit/${x.encounterId}`)}>{t("today.open")}</Btn> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      </div>
    </div>
  );
}
