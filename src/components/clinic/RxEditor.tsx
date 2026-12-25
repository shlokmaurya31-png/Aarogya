"use client";
import { useEffect, useState } from "react";
import { useClinicT } from "@/lib/clinic/i18n";
import { carriedMedicines, linesWithoutStrength } from "@/lib/clinic/rxStrength";
import { api, Btn, Field, Note, Panel, Pick, TextIn } from "./ui";

/**
 * Clinic first — the prescription (the 30-second repeat): "Repeat last" or a favourite fills the lines; the safety
 * check runs on the draft; "Sign and print" signs every line at once and opens the PDF to print.
 */
interface Line { inn: string; brand?: string; strength?: string; form?: string; dose: string; frequency: string; days?: number; timing: string; instructions?: string }
interface Usual { form?: string; strength?: string; dose: string; frequency: string; days?: number; timing: string }
interface Hit { inn: string; brand?: string; strength?: string; form?: string; source: string; review?: string; usual?: Usual }
interface Flag { rule: string; severity: "warning" | "danger"; message: string }
const FREQ = ["OD", "BD", "TDS", "QID", "HS", "SOS", "STAT", "WEEKLY"];
const TIMING = ["ANY", "AFTER_FOOD", "BEFORE_FOOD", "WITH_FOOD", "EMPTY_STOMACH", "BEDTIME"];

export function RxEditor({ encounterId, canRepeat, signed, finished, onSigned }: { encounterId: string; canRepeat: boolean; signed: boolean; finished: boolean; onSigned: () => void }) {
  const { t } = useClinicT();
  const [lines, setLines] = useState<Line[]>([]);
  const [repeated, setRepeated] = useState<"NONE" | "LAST" | "FAVOURITE">("NONE");
  /** The medicines that came from an earlier prescription or a favourite: each needs a strength before signing. */
  const [carried, setCarried] = useState<string[]>([]);
  const noStrength = linesWithoutStrength(lines, carried);
  const [favId, setFavId] = useState<string | undefined>();
  const [favs, setFavs] = useState<{ id: string; label: string; lines: Line[] }[]>([]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; hits: Hit[] }>({ q: "", hits: [] });
  const hits = q.trim().length >= 2 && found.q === q.trim() ? found.hits : [];
  const [checked, setChecked] = useState<{ key: string; lines: { index: number; flags: Flag[]; known: boolean; strengths: string[] }[] }>({ key: "", lines: [] });
  const linesKey = JSON.stringify(lines);
  const flags = !signed && checked.key === linesKey ? checked.lines : [];
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [favName, setFavName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pdf, setPdf] = useState<string | null>(null);

  useEffect(() => { api<{ favourites: typeof favs }>("/api/clinic/favourites").then((r) => setFavs(r.favourites)).catch(() => undefined); }, []);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const h = setTimeout(() => api<{ hits: Hit[] }>(`/api/clinic/medicines?q=${encodeURIComponent(term)}`).then((r) => setFound({ q: term, hits: r.hits })).catch(() => setFound({ q: term, hits: [] })), 200);
    return () => clearTimeout(h);
  }, [q]);
  useEffect(() => {
    if (!lines.length || signed) return;
    const key = linesKey;
    const h = setTimeout(() => api<{ lines: typeof flags }>(`/api/clinic/visits/${encounterId}/prescription/check`, { body: { lines: JSON.parse(key) } }).then((r) => setChecked({ key, lines: r.lines })).catch(() => undefined), 300);
    return () => clearTimeout(h);
  }, [linesKey, lines.length, encounterId, signed]);

  async function repeatLast() {
    setErr(null);
    const r = await api<{ lines: Line[] }>(`/api/clinic/visits/${encounterId}/prescription`).catch((x) => { setErr((x as Error).message); return { lines: [] }; });
    if (r.lines.length) { setLines(r.lines); setCarried(carriedMedicines(r.lines)); setRepeated("LAST"); setFavId(undefined); } else setErr(t("rx.empty"));
  }
  function applyFav(id: string) {
    const f = favs.find((x) => x.id === id);
    if (f) { setLines(f.lines); setCarried(carriedMedicines(f.lines)); setRepeated("FAVOURITE"); setFavId(id); }
  }
  function add(h: Hit) {
    // The doctor's own last choice for this medicine fills the line (when it's the same form); otherwise a tablet or
    // capsule starts at 1. Anything else waits for the doctor's dose: signing stays disabled until every line has one.
    const u = h.usual && (!h.form || !h.usual.form || h.usual.form === h.form) ? h.usual : undefined;
    const form = h.form ?? u?.form;
    const strength = h.strength ?? (h.form ? undefined : u?.strength);
    setLines((ls) => [...ls, {
      inn: h.inn, ...(h.brand ? { brand: h.brand } : {}), ...(strength ? { strength } : {}), ...(form ? { form } : {}),
      dose: u?.dose ?? (form === "TAB" || form === "CAP" ? "1" : ""), frequency: u?.frequency ?? "BD", days: u ? u.days : 5, timing: u?.timing ?? "AFTER_FOOD",
    }]);
    setQ(""); setFound({ q: "", hits: [] });
  }
  const edit = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function sign() {
    setBusy(true); setErr(null);
    try {
      const overrides = Object.fromEntries(Object.entries(reasons).filter(([, v]) => v.trim().length >= 5));
      const r = await api<{ downloadUrl: string }>(`/api/clinic/visits/${encounterId}/prescription`, { body: { lines, repeated, ...(favId ? { favouriteId: favId } : {}), overrides } });
      setPdf(r.downloadUrl);
      window.open(r.downloadUrl, "_blank", "noopener");
      onSigned();
    } catch (x) { setErr((x as Error).message || t("common.error")); }
    setBusy(false);
  }
  async function reprint() {
    try { const r = await api<{ downloadUrl: string }>(`/api/clinic/visits/${encounterId}/prescription/print`, { body: {} }); setPdf(r.downloadUrl); window.open(r.downloadUrl, "_blank", "noopener"); } catch (x) { setErr((x as Error).message); }
  }
  async function saveFav() {
    if (favName.trim().length < 2) return;
    try { await api("/api/clinic/favourites", { body: { label: favName.trim(), lines } }); setFavName(""); const r = await api<{ favourites: typeof favs }>("/api/clinic/favourites"); setFavs(r.favourites); } catch (x) { setErr((x as Error).message); }
  }

  if (signed) {
    return (
      <Panel title={t("rx.title")}>
        <p className="mb-2 font-medium text-emerald-900" data-testid="rx-signed">{t("rx.signed")}</p>
        <div className="flex flex-wrap gap-2">
          <Btn tone="plain" onClick={() => void reprint()}>{t("rx.print")}</Btn>
          {pdf ? <a href={pdf} target="_blank" rel="noopener" className="min-h-12 py-3 underline" data-testid="rx-pdf">PDF</a> : null}
        </div>
        {err ? <div className="mt-2"><Note tone="error">{err}</Note></div> : null}
      </Panel>
    );
  }
  if (finished) return null;

  return (
    <Panel title={t("rx.title")} actions={canRepeat ? <div className="flex flex-wrap gap-2"><Btn tone="plain" onClick={() => void repeatLast()} data-testid="repeat-last">{t("rx.repeatLast")}</Btn></div> : undefined}>
      {favs.length ? (
        <Field label={t("rx.favourites")} className="mb-3">
          <Pick value={favId ?? ""} onChange={(e) => applyFav(e.target.value)}><option value="">—</option>{favs.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</Pick>
        </Field>
      ) : null}
      <Field label={t("rx.search")} hint={t("rx.pendingReview")}><TextIn type="search" name="medicineSearch" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
      {hits.length ? (
        <ul className="mt-1 max-h-60 overflow-auto rounded-lg border border-hairline" role="listbox" aria-label={t("rx.search")}>
          {hits.map((h, i) => (
            <li key={`${h.brand ?? ""}${h.inn}${i}`}>
              <button type="button" role="option" aria-selected="false" className="min-h-12 w-full px-3 text-start hover:bg-slate-50" onClick={() => add(h)}>
                <strong>{h.inn}</strong>{h.strength ? ` ${h.strength}` : ""}{h.form ? ` · ${h.form}` : ""}{h.brand ? ` (${h.brand})` : ""}
                {h.usual ? <span className="ms-2 text-[13px] text-emerald-800">{t("rx.usual")}: {h.usual.dose} {h.usual.frequency}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {lines.length === 0 ? <p className="mt-3 text-text-secondary">{t("rx.empty")}</p> : (
        <ol className="mt-3 flex flex-col gap-3">
          {lines.map((l, i) => {
            const f = flags.find((x) => x.index === i);
            const needsStrength = noStrength.includes(i);
            const danger = f?.flags.some((x) => x.severity === "danger");
            return (
              <li key={i} className="rounded-lg border border-hairline p-2" data-testid="rx-line">
                <div className="flex items-center justify-between gap-2">
                  <strong>{l.inn}{l.strength ? ` ${l.strength}` : ""}{l.brand ? ` (${l.brand})` : ""}</strong>
                  <button type="button" className="min-h-10 px-2 text-[14px] text-danger" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>{t("rx.remove")}</button>
                </div>
                {f && !f.known ? <p className="text-[12px] text-amber-800">{t("rx.notInList")}</p> : null}
                {needsStrength ? (
                  <div className="mt-2" data-testid="strength-needed">
                    <p id={`strength-${i}`} role="alert" className="text-[14px] font-semibold text-red-800">{t("rx.strengthNeeded")}</p>
                    <div className="mt-1 flex flex-wrap gap-2">{(f?.strengths ?? []).map((s) => <Btn key={s} tone="plain" onClick={() => edit(i, { strength: s })}>{s}</Btn>)}</div>
                  </div>
                ) : null}
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <Field label={t("rx.strength")}><TextIn maxLength={40} value={l.strength ?? ""} onChange={(e) => edit(i, { strength: e.target.value || undefined })} aria-invalid={needsStrength || undefined} aria-describedby={needsStrength ? `strength-${i}` : undefined} className={needsStrength ? "border-2 border-red-700 bg-red-50" : undefined} /></Field>
                  <Field label={t("rx.dose")}><TextIn value={l.dose} onChange={(e) => edit(i, { dose: e.target.value })} /></Field>
                  <Field label={t("rx.frequency")}><Pick value={l.frequency} onChange={(e) => edit(i, { frequency: e.target.value })}>{FREQ.map((x) => <option key={x} value={x}>{x}</option>)}</Pick></Field>
                  <Field label={t("rx.days")}><TextIn inputMode="numeric" value={l.days ?? ""} onChange={(e) => edit(i, { days: e.target.value ? Number(e.target.value) : undefined })} /></Field>
                  <Field label={t("rx.timing")}><Pick value={l.timing} onChange={(e) => edit(i, { timing: e.target.value })}>{TIMING.map((x) => <option key={x} value={x}>{x.replace(/_/g, " ").toLowerCase()}</option>)}</Pick></Field>
                </div>
                <Field label={t("rx.instructions")} className="mt-2"><TextIn value={l.instructions ?? ""} onChange={(e) => edit(i, { instructions: e.target.value || undefined })} /></Field>
                {f?.flags.map((x, k) => <p key={k} className={`mt-1 text-[13px] ${x.severity === "danger" ? "font-semibold text-red-800" : "text-amber-800"}`}>{x.message}</p>)}
                {danger ? <Field label={t("rx.allergyReason")} className="mt-2"><TextIn value={reasons[String(i)] ?? ""} onChange={(e) => setReasons((r) => ({ ...r, [String(i)]: e.target.value }))} /></Field> : null}
              </li>
            );
          })}
        </ol>
      )}
      {err ? <div className="mt-3"><Note tone="error">{err}</Note></div> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Btn onClick={() => void sign()} disabled={busy || lines.length === 0 || lines.some((l) => !l.dose) || noStrength.length > 0} data-testid="sign-print">{t("rx.signPrint")}</Btn>
        {lines.length ? (
          <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void saveFav(); }}>
            <TextIn aria-label={t("rx.favouriteName")} placeholder={t("rx.favouriteName")} value={favName} onChange={(e) => setFavName(e.target.value)} className="w-44" />
            <Btn tone="plain" type="submit">{t("rx.saveFavourite")}</Btn>
          </form>
        ) : null}
      </div>
    </Panel>
  );
}
