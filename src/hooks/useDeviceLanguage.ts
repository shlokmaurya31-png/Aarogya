"use client";
import { useSyncExternalStore } from "react";
import type { LanguageCode } from "@/lib/i18nShell";
import { useLanguageStore } from "@/store/useLanguageStore";

const never = () => () => undefined;

/** The language kept on this device (English in the server's HTML, so the first paint matches it). */
export function useDeviceLanguage(): { lang: LanguageCode; dir: "ltr" | "rtl"; setLanguage: (l: LanguageCode) => void } {
  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  const onDevice = useSyncExternalStore(never, () => true, () => false);
  const lang = onDevice ? language : "en";
  return { lang, dir: lang === "ur" ? "rtl" : "ltr", setLanguage };
}
