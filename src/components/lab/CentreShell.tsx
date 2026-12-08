"use client";
import type { ReactNode } from "react";
import { useLabT } from "@/lib/lab/i18n";
import { LanguagePick } from "./LabScreens";

/** The collection centre's header: its name and the language; one screen, no tabs. */
export function CentreShell({ children, centreName }: { children: ReactNode; centreName: string }) {
  const { t, lang, dir } = useLabT();
  return (
    <div lang={lang} dir={dir} className="min-h-dvh bg-[#f6f7f6] text-text-primary">
      <header className="sticky top-0 z-10 border-b border-hairline bg-card print:hidden">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 px-3 py-2">
          <span className="font-semibold">{t("centre.title")}</span>
          <span className="truncate text-[14px] text-text-secondary">{centreName}</span>
          <span className="ms-auto"><LanguagePick /></span>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-4xl p-3">{children}</main>
    </div>
  );
}
