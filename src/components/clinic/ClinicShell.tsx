"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";
import { useLanguageStore } from "@/store/useLanguageStore";
import { useClinicT, type ClinicKey } from "@/lib/clinic/i18n";
import { PillTabs } from "@/components/kit";
import { ThemeToggle } from "@/components/navigation/ThemeToggle";
import { api } from "./ui";
import { DemoBanner, Feedback, usePilotState } from "./PilotKit";
import { IdleWatch, SignOut } from "./SignOut";

const SELECT = "min-h-10 rounded-full border border-hairline-strong bg-card px-3 text-[14px] text-text-secondary";

interface Place { facilityId: string; name: string; kind: string; surface: string }

/**
 * Clinic first — the clinic's frame: the place switcher (one doctor, several places; the session's active facility),
 * the language (11; Urdu right to left), and four tabs, in the original
 * hospital portal's look (components/kit). Bottom tabs on a phone, a pill group at the top on a wider screen.
 */
export function ClinicShell({ children, userName }: { children: ReactNode; userName: string }) {
  const { t, lang, dir } = useClinicT();
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  const language = useLanguageStore((s) => s.language);
  const path = usePathname();
  const router = useRouter();
  const [places, setPlaces] = useState<Place[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const pilot = usePilotState();

  useEffect(() => {
    api<{ facilities: Place[]; active: string | null }>("/api/clinic/facilities").then((r) => { setPlaces(r.facilities); setActive(r.active); }).catch(() => undefined);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    return () => { document.documentElement.lang = "en"; document.documentElement.dir = "ltr"; };
  }, [lang, dir]);

  async function switchTo(facilityId: string) {
    const r = await api<{ surface: string }>("/api/clinic/facilities", { body: { facilityId } });
    setActive(facilityId);
    router.push(r.surface);
    router.refresh();
  }

  const tabs: [string, ClinicKey][] = [["/clinic", "nav.today"], ["/clinic/follow-ups", "nav.followUps"], ["/clinic/day", "nav.day"], ["/clinic/settings", "nav.settings"]];
  const clinics = places.filter((p) => p.kind === "CLINIC" || p.kind === "HOSPITAL");
  const current = active ?? clinics.find((p) => p.kind === "CLINIC")?.facilityId ?? "";

  return (
    <div lang={lang} dir={dir} className="min-h-dvh bg-ink pb-20 text-text-primary sm:pb-0">
      {/* No backdrop blur here: it would pin the phone's bottom tabs and the feedback form to the header. */}
      <header className="sticky top-0 z-10 border-b border-hairline bg-ink print:hidden">
        <DemoBanner demo={!!pilot?.demo} />
        <div className="mx-auto flex max-w-[1160px] flex-wrap items-center gap-2 px-4 py-2.5">
          <span className="flex items-center gap-2 text-[14px] font-semibold"><span aria-hidden className="size-2 rounded-full bg-cyan shadow-[0_0_10px_2px_var(--color-cyan)]" />{t("shell.clinic")}</span>
          {clinics.length > 0 ? (
            <label className="flex min-w-0 items-center gap-1 text-[13px] text-text-secondary">
              <span className="sr-only">{t("shell.place")}</span>
              <select aria-label={t("shell.place")} value={current} onChange={(e) => void switchTo(e.target.value)} className={`${SELECT} max-w-[12rem] sm:max-w-[16rem]`}>
                {clinics.map((p) => <option key={p.facilityId} value={p.facilityId}>{p.name}</option>)}
              </select>
            </label>
          ) : null}
          <PillTabs label={t("shell.clinic")} tabs={tabs.map(([href, key]) => ({ href, text: t(key), on: href === "/clinic" ? path === "/clinic" || path.startsWith("/clinic/visit") : path.startsWith(href) }))}
            className="fixed inset-x-0 bottom-0 z-20 border-t border-hairline bg-ink px-2 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] sm:static sm:order-last sm:w-full sm:border-t-0 sm:p-0 [&>ul]:sm:w-fit print:hidden" />
          <span className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            <span className="hidden text-[13px] text-text-secondary md:inline">{userName}</span>
            <Feedback />
            <select aria-label={t("shell.language")} value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)} className={SELECT}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.nativeLabel}</option>)}
            </select>
            <ThemeToggle className="min-h-10" />
            <SignOut />
          </span>
        </div>
      </header>
      <IdleWatch />
      <main id="main" className="mx-auto max-w-[1160px] px-4 py-5 sm:py-7">{children}</main>
    </div>
  );
}
