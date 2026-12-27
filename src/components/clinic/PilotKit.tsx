"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useClinicT, type ClinicKey } from "@/lib/clinic/i18n";
import { screenshot } from "@/lib/clinic/screenshot";
import { api, Btn, Field, Note, Panel, TextIn } from "./ui";

/**
 * Clinic pilot (f) — the clinic's pilot kit: the "Demo" banner on every screen of the demo clinic, "Send feedback"
 * (free text and, if wanted, a masked picture of the screen, previewed before sending), the first-run checklist on
 * Today (gone once every step is done), and the clinic's phone and fee in Settings.
 */
type Step = { step: "profile" | "timings" | "fees" | "firstPatient" | "firstPrescription"; done: boolean };
interface PilotState { demo: boolean; checklist: Step[] | null }

export function usePilotState() {
  const [s, setS] = useState<PilotState | null>(null);
  const path = usePathname();
  useEffect(() => { api<PilotState>("/api/clinic/pilot").then(setS).catch(() => undefined); }, [path]);
  return s;
}

export function DemoBanner({ demo }: { demo: boolean }) {
  const { t } = useClinicT();
  if (!demo) return null;
  return (
    <div role="note" className="bg-amber-400 px-3 py-1.5 text-center text-[14px] font-semibold text-amber-950" data-testid="demo-banner">
      {t("demo.banner")}
    </div>
  );
}

export function Checklist({ steps }: { steps: Step[] | null }) {
  const { t } = useClinicT();
  if (!steps) return null;
  const href: Record<Step["step"], string> = { profile: "/clinic/settings", timings: "/clinic/settings", fees: "/clinic/settings", firstPatient: "/clinic", firstPrescription: "/clinic" };
  return (
    <Panel title={t("check.title")}>
      <ol className="flex flex-col gap-1" data-testid="first-run-checklist">
        {steps.map((s) => (
          <li key={s.step} className="flex min-h-10 items-center gap-2 text-[15px]" data-testid={`check-${s.step}`} data-done={s.done}>
            <span aria-hidden className={`inline-flex h-6 w-6 items-center justify-center rounded-full border ${s.done ? "border-emerald bg-emerald text-ink" : "border-hairline"}`}>{s.done ? "✓" : ""}</span>
            {s.done ? <span className="text-text-secondary line-through decoration-1">{t(`check.${s.step}` as ClinicKey)}<span className="sr-only"> · {t("check.done")}</span></span>
              : s.step === "firstPatient" || s.step === "firstPrescription" ? <span>{t(`check.${s.step}` as ClinicKey)}</span>
              : <Link href={href[s.step]} className="underline">{t(`check.${s.step}` as ClinicKey)}</Link>}
          </li>
        ))}
      </ol>
      <a href="/clinic/getting-started" className="mt-2 inline-flex min-h-12 items-center underline" data-testid="getting-started-link">{t("check.sheet")}</a>
    </Panel>
  );
}

/** "Send feedback": a button in the frame; the form opens below the header. */
export function Feedback() {
  const { t } = useClinicT();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [shot, setShot] = useState<{ dataUrl: string; text: string } | null>(null);
  const [want, setWant] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const take = useCallback(async () => {
    try { setShot(await screenshot(document.body, { skip: "[data-feedback-ui]" })); } catch (x) { setWant(false); setMsg({ tone: "error", text: (x as Error).message }); }
  }, []);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api("/api/clinic/feedback", { body: { text, screen: path.replace(/\/[a-z0-9]{20,}/gi, "/:id").slice(0, 80), ...(want && shot ? { screenshot: shot.dataUrl } : {}) } });
      setMsg({ tone: "ok", text: t("fb.sent") }); setText(""); setShot(null); setWant(false); setOpen(false);
    } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
    setBusy(false);
  }
  return (
    <div data-feedback-ui className="print:hidden">
      <button type="button" onClick={() => { setOpen((o) => !o); setMsg(null); }} aria-expanded={open} className="min-h-10 rounded-full border border-hairline-strong bg-card px-3.5 text-[13px] text-text-secondary hover:text-cyan" data-testid="feedback-open">{t("fb.open")}</button>
      {msg && !open ? <p role="status" className="fixed inset-x-3 top-16 z-20 mx-auto max-w-md rounded-2xl border border-hairline bg-card p-3 text-[14px] shadow" data-testid="feedback-status">{msg.text}</p> : null}
      {open ? (
        <form onSubmit={send} className="fixed inset-x-3 top-16 z-20 mx-auto flex max-h-[80dvh] max-w-md flex-col gap-3 overflow-auto rounded-[20px] border border-hairline-strong bg-card p-4 shadow-lg" data-testid="feedback-form">
          <Field label={t("fb.text")} hint={t("fb.noPatient")}>
            <textarea required minLength={3} maxLength={2000} rows={4} value={text} onChange={(e) => setText(e.target.value)} className="w-full rounded-2xl border border-hairline bg-card px-3 py-2 text-[16px]" data-testid="feedback-text" />
          </Field>
          <label className="flex min-h-12 items-center gap-2 text-[15px]">
            <input type="checkbox" className="h-5 w-5" checked={want} onChange={(e) => { setWant(e.target.checked); if (e.target.checked && !shot) void take(); }} data-testid="feedback-shot" />
            {t("fb.shot")}
          </label>
          {want && shot ? (
            <figure>
              <figcaption className="mb-1 text-[14px]">{t("fb.preview")}</figcaption>
              {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made in the browser */}
              <img src={shot.dataUrl} alt={t("fb.previewAlt")} className="w-full rounded border border-hairline" data-testid="feedback-preview" />
              <template data-testid="feedback-masked">{shot.text}</template>
            </figure>
          ) : null}
          {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
          <div className="flex gap-2">
            <Btn type="submit" disabled={busy || (want && !shot)} data-testid="feedback-send">{t("fb.send")}</Btn>
            <Btn type="button" tone="plain" onClick={() => setOpen(false)}>{t("fb.cancel")}</Btn>
          </div>
        </form>
      ) : null}
    </div>
  );
}

/** Settings: the clinic's phone (on its letterhead) and the doctor's fee. */
export function ClinicBasics({ settings, reload }: { settings: { version: number; letterhead: { name: string; addressLines: string[]; phone?: string }; location: { id: string; feeMinor: number | null } | null }; reload: () => void }) {
  const { t } = useClinicT();
  const [phone, setPhone] = useState(settings.letterhead.phone ?? "");
  const [fee, setFee] = useState(settings.location?.feeMinor ? String(settings.location.feeMinor / 100) : "");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setMsg(null);
    try {
      if (phone.trim() !== (settings.letterhead.phone ?? "")) await api("/api/clinic/settings", { method: "PATCH", body: { version: settings.version, letterhead: { name: settings.letterhead.name, addressLines: settings.letterhead.addressLines, ...(phone.trim() ? { phone: phone.trim() } : {}) } } });
      const minor = Math.round(Number(fee || 0) * 100);
      if (settings.location && minor !== (settings.location.feeMinor ?? 0)) await api(`/api/doctor/locations/${settings.location.id}`, { method: "PATCH", body: { feeMinor: minor } });
      setMsg({ tone: "ok", text: t("settings.saved") }); reload();
    } catch (x) { setMsg({ tone: "error", text: (x as Error).message }); }
  }
  return (
    <Panel title={t("settings.basics")}>
      <form onSubmit={save} className="flex flex-wrap items-end gap-2" data-testid="clinic-basics">
        <Field label={t("settings.phone")} className="min-w-[12rem] flex-1"><TextIn type="tel" name="clinicPhone" value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
        {settings.location ? <Field label={t("settings.fee")} className="w-32"><TextIn inputMode="numeric" name="fee" value={fee} onChange={(e) => setFee(e.target.value)} /></Field> : null}
        <Btn type="submit" tone="plain">{t("settings.save")}</Btn>
      </form>
      {msg ? <Note tone={msg.tone}>{msg.text}</Note> : null}
    </Panel>
  );
}
