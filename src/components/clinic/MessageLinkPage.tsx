"use client";
import { useEffect, useState } from "react";
import { useClinicT } from "@/lib/clinic/i18n";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";
import { useLanguageStore } from "@/store/useLanguageStore";
import { api, Btn, Note } from "./ui";

type Open = { ok: true; title: string; facilityName: string; issuedAt: string; downloadUrl: string; opensLeft: number } | { ok: false; reason: string };

export function MessageLinkPage({ token }: { token: string }) {
  const { t, lang, dir } = useClinicT();
  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  const [r, setR] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { document.documentElement.lang = lang; document.documentElement.dir = dir; }, [lang, dir]);
  async function open() {
    setBusy(true);
    try { setR(await api<Open>("/api/m/open", { body: { token } })); } catch { setR({ ok: false, reason: "EXPIRED" }); }
    setBusy(false);
  }
  return (
    <main id="main" lang={lang} dir={dir} className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <h1 className="text-[22px] font-semibold">{t("link.title")}</h1>
        <select aria-label={t("shell.language")} value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)} className="min-h-10 rounded-md border border-hairline bg-card px-2">
          {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.nativeLabel}</option>)}
        </select>
      </div>
      {!r ? (
        <>
          <p className="text-text-secondary">{t("link.lead")}</p>
          <Btn onClick={() => void open()} disabled={busy} data-testid="open-link">{t("link.open")}</Btn>
        </>
      ) : r.ok ? (
        <div className="flex flex-col gap-2" data-testid="link-opened">
          <p className="font-semibold">{r.facilityName}</p>
          <p>{new Date(r.issuedAt).toLocaleString()}</p>
          <a href={r.downloadUrl} target="_blank" rel="noopener" className="inline-flex min-h-12 items-center justify-center rounded-lg bg-[#0b5c4b] px-4 text-white">{r.title} (PDF)</a>
        </div>
      ) : <Note tone="error">{t("link.expired")}</Note>}
      <a href="/patient-login" className="min-h-12 py-3 underline">{t("link.signIn")}</a>
    </main>
  );
}
