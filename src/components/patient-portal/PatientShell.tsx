"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  LogOut, Home, CalendarDays, FileText, Pill, Receipt,
  ShieldCheck, Users, User as UserIcon, ClipboardList, ListChecks, KeyRound,
  FolderUp, Stethoscope, Ellipsis,
} from "lucide-react";
import { ToastViewport } from "@/components/shared/ToastViewport";
import { ThemeToggle } from "@/components/navigation/ThemeToggle";
import { AiAssistantProvider, AiCommandBar } from "@/components/ai/PortalAssistant";
import { OfflineBanner } from "./OfflineRx";
import { clearAppData } from "@/lib/pwa/clearCaches";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";
import { useShellTranslation } from "@/hooks/useShellTranslation";
import { useLanguageStore } from "@/store/useLanguageStore";
import { usePxT } from "@/lib/patient/pxI18n";
import { cn } from "@/lib/utils";

/**
 * The patient app's shell, in the original layout (docs/UI_RESTORE_DESIGN.md §4): one translucent top bar with the
 * brand, pill tabs, and the person's name, theme, language and sign-out; on a phone the tabs sit at the bottom. Six
 * everyday screens are tabs (four on a phone); every other screen is one tap away under More.
 *
 * Flagship 5 (6b): the shell speaks the person's app language: the page's
 * lang and direction (Urdu right to left), the navigation, sign-out, the
 * language picker and the skip link. A screen whose text isn't translated
 * yet is marked as English (lang="en", left to right) so a screen reader
 * pronounces it correctly (docs/MOBILE_ACCESSIBILITY.md §3).
 */
const NAV = [
  { href: "/patient", label: "patient.nav.home", icon: Home },
  { href: "/patient/appointments", label: "patient.nav.appointments", icon: CalendarDays },
  { href: "/patient/doctors", label: "patient.nav.doctors", icon: Stethoscope },
  { href: "/patient/household", label: "patient.nav.household", icon: Users },
  { href: "/patient/queue", label: "patient.nav.queue", icon: ListChecks },
  { href: "/patient/share", label: "patient.nav.share", icon: KeyRound },
  { href: "/patient/records", label: "patient.nav.records", icon: ClipboardList },
  { href: "/patient/reports", label: "patient.nav.reports", icon: FileText },
  { href: "/patient/documents", label: "patient.nav.documents", icon: FolderUp },
  { href: "/patient/medications", label: "patient.nav.medications", icon: Pill },
  { href: "/patient/billing", label: "patient.nav.billing", icon: Receipt },
  { href: "/patient/insurance", label: "patient.nav.insurance", icon: ShieldCheck },
  { href: "/patient/consent", label: "patient.nav.consent", icon: ShieldCheck },
  { href: "/patient/family", label: "patient.nav.family", icon: Users },
  { href: "/patient/profile", label: "patient.nav.profile", icon: UserIcon },
];

type Item = (typeof NAV)[number];
const pick = (...hrefs: string[]) => hrefs.map((h) => NAV.find((n) => n.href === h)!);
const TABS = pick("/patient", "/patient/appointments", "/patient/medications", "/patient/reports", "/patient/insurance", "/patient/records");
const PHONE_TABS = pick("/patient", "/patient/appointments", "/patient/records", "/patient/insurance");
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => [...w][0] ?? "").join("").toUpperCase();

/** The screens that aren't tabs. Closes on a choice, on Escape and on a press outside it. */
function More({ items, isActive, up }: { items: Item[]; isActive: (href: string) => boolean; up?: boolean }) {
  const { t } = useShellTranslation();
  const { t: px } = usePxT();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", key); };
  }, [open]);
  const on = items.some((i) => isActive(i.href));
  return (
    <div ref={box} className={up ? "flex-1" : "relative"}>
      <button ref={button} type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={up ? cn(PHONE_TAB, on ? "text-cyan" : "text-text-secondary") : cn(TAB, on ? TAB_ON : TAB_OFF)}>
        {up ? <Ellipsis size={18} aria-hidden /> : null}{px("nav.more")}
      </button>
      {open ? (
        <ul className={cn("absolute z-50 grid gap-0.5 rounded-[20px] border border-hairline-strong bg-card p-2", up ? "inset-x-2 bottom-full mb-2 grid-cols-2" : "end-0 top-full mt-2 w-60")}>
          {items.map((i) => (
            <li key={i.href}>
              <Link href={i.href} onClick={() => setOpen(false)} aria-current={isActive(i.href) ? "page" : undefined} className={cn("flex min-h-11 items-center gap-2.5 rounded-2xl px-3 py-2 text-[13px]", isActive(i.href) ? "bg-cyan/10 font-medium text-cyan" : "text-text-secondary hover:bg-fill-hover hover:text-text-primary")}>
                <i.icon size={15} aria-hidden className="shrink-0" /> <span className="min-w-0">{t(i.label)}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
const TAB = "flex min-h-9 items-center whitespace-nowrap rounded-full border px-3 text-[12.5px] transition-colors";
const TAB_ON = "border-cyan/25 bg-cyan/10 font-medium text-cyan";
const TAB_OFF = "border-transparent text-text-secondary hover:text-text-primary";
const PHONE_TAB = "flex min-h-13 w-full flex-col items-center justify-center gap-0.5 px-1 text-center text-[11px] leading-tight";

export function PatientShell({ children, displayName }: { children: React.ReactNode; displayName: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const { t, language } = useShellTranslation();
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ur" ? "rtl" : "ltr";
    return () => { document.documentElement.lang = "en"; document.documentElement.dir = "ltr"; };
  }, [language]);

  async function handleLogout() {
    await fetch("/api/scholar-auth/logout", { method: "POST" });
    await clearAppData();
    router.push("/patient/login");
    router.refresh();
  }

  const isActive = (href: string) => (href === "/patient" ? pathname === "/patient" : pathname.startsWith(href));

  return (
    <AiAssistantProvider role="PATIENT" displayName={displayName}>
    <div className="min-h-screen bg-ink pb-36 text-text-primary lg:pb-0">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded-full focus:bg-card focus:px-3 focus:py-2 focus:text-[13px]">{t("patient.skip")}</a>
      <ToastViewport />
      <header className="sticky top-0 z-40 border-b border-hairline bg-ink/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1180px] items-center gap-2 px-4 py-2.5 sm:gap-3">
          <Link href="/patient" className="flex min-h-9 shrink-0 items-center gap-2 text-[13.5px] font-semibold">
            <span aria-hidden className="size-2 rounded-full bg-cyan shadow-[0_0_10px_2px_var(--color-cyan)]" />Aarogya
          </Link>
          <nav aria-label={t("patient.nav.label")} className="hidden flex-1 justify-center lg:flex">
            <ul className="flex items-center gap-0.5">
              {TABS.map((i) => <li key={i.href}><Link href={i.href} aria-current={isActive(i.href) ? "page" : undefined} className={cn(TAB, isActive(i.href) ? TAB_ON : TAB_OFF)}>{t(i.label)}</Link></li>)}
              <li><More items={NAV.filter((n) => !TABS.includes(n))} isActive={isActive} /></li>
            </ul>
          </nav>
          <div className="ms-auto flex min-w-0 items-center gap-1.5 sm:gap-2 lg:ms-0">
            <AiCommandBar className="shrink-0 xl:max-w-44 lg:[&>kbd]:hidden lg:[&>span]:hidden xl:[&>span]:inline" />
            <select aria-label={t("patient.language")} value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)} className="min-h-9 w-20 rounded-full border border-hairline-strong bg-card px-2 text-[12px] text-text-secondary sm:w-auto">
              {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.nativeLabel}</option>)}
            </select>
            <ThemeToggle className="min-h-9" />
            <Link href="/patient/profile" aria-label={`${initials(displayName)} ${displayName}: ${t("patient.nav.profile")}`} className="hidden size-9 shrink-0 items-center justify-center rounded-full border border-cyan/20 bg-cyan/10 text-[12px] font-semibold text-cyan sm:flex">{initials(displayName)}</Link>
            <button type="button" onClick={handleLogout} aria-label={t("patient.signOut")} title={t("patient.signOut")} className="flex size-9 shrink-0 items-center justify-center rounded-full border border-hairline text-text-secondary hover:border-red/30 hover:text-red">
              <LogOut size={14} aria-hidden />
            </button>
          </div>
        </div>
      </header>

      {/* The screens' own text is English until translated: marked so (lang, direction) for screen readers. */}
      <main id="main" tabIndex={-1} lang="en" dir="ltr" className="mx-auto w-full min-w-0 max-w-[1180px] px-4 py-6 outline-none sm:py-8"><OfflineBanner />{children}</main>

      <nav aria-label={t("patient.nav.label")} data-bottom-tabs className="fixed inset-x-0 bottom-0 z-40 flex border-t border-hairline bg-ink pb-[env(safe-area-inset-bottom)] lg:hidden">
        {PHONE_TABS.map((i) => (
          <Link key={i.href} href={i.href} aria-current={isActive(i.href) ? "page" : undefined} className={cn(PHONE_TAB, "flex-1", isActive(i.href) ? "font-medium text-cyan" : "text-text-secondary")}>
            <i.icon size={18} aria-hidden />{t(i.label)}
          </Link>
        ))}
        <More up items={NAV.filter((n) => !PHONE_TABS.includes(n))} isActive={isActive} />
      </nav>
    </div>
    </AiAssistantProvider>
  );
}
