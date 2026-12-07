"use client";
import { useCallback, useEffect, useState } from "react";
import { useLanguageStore } from "@/store/useLanguageStore";
import type { LanguageCode } from "@/lib/i18nShell";
import en, { type ClinicKey } from "./en";

export type { ClinicKey };
export type ClinicDict = Record<ClinicKey, string>;

/** One language per download: each file is its own chunk. */
export const LOADERS: Record<Exclude<LanguageCode, "en">, () => Promise<{ default: ClinicDict }>> = {
  hi: () => import("./hi"), bn: () => import("./bn"), mr: () => import("./mr"), te: () => import("./te"), ta: () => import("./ta"),
  gu: () => import("./gu"), ur: () => import("./ur"), kn: () => import("./kn"), or: () => import("./or"), ml: () => import("./ml"),
};

export function fill(text: string, vars?: Record<string, string | number>) {
  return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}

/** The clinic screens' text in the app language (English until the chosen language has loaded). */
export function useClinicT() {
  const language = useLanguageStore((s) => s.language);
  const [loaded, setLoaded] = useState<Partial<Record<LanguageCode, ClinicDict>>>({});
  useEffect(() => {
    let live = true;
    if (language !== "en" && !loaded[language]) LOADERS[language]?.().then((m) => { if (live) setLoaded((x) => ({ ...x, [language]: m.default })); }).catch(() => undefined);
    return () => { live = false; };
  }, [language, loaded]);
  const lang: LanguageCode = language === "en" || !loaded[language] ? "en" : language;
  const d = lang === "en" ? en : loaded[lang]!;
  // Stable while the language is: a screen may use t inside an effect's dependencies without re-running it each render.
  const t = useCallback((key: ClinicKey, vars?: Record<string, string | number>) => fill(d[key] ?? en[key], vars), [d]);
  return { t, lang, dir: lang === "ur" ? ("rtl" as const) : ("ltr" as const) };
}
