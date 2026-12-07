"use client";
import { useEffect, useState } from "react";
import { useLanguageStore } from "@/store/useLanguageStore";
import type { LanguageCode } from "@/lib/i18nShell";
import en, { type PxKey } from "./en";

export type { PxKey };
export type PxDict = Record<PxKey, string>;

/** One language per download: each file is its own chunk. */
export const LOADERS: Record<Exclude<LanguageCode, "en">, () => Promise<{ default: PxDict }>> = {
  hi: () => import("./hi"), bn: () => import("./bn"), mr: () => import("./mr"), te: () => import("./te"), ta: () => import("./ta"),
  gu: () => import("./gu"), ur: () => import("./ur"), kn: () => import("./kn"), or: () => import("./or"), ml: () => import("./ml"),
};

export function fill(text: string, vars?: Record<string, string | number>) {
  return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}

/** The patient experience screens' text in the app language (English until the chosen language has loaded). */
export function usePxT() {
  const language = useLanguageStore((s) => s.language);
  const [loaded, setLoaded] = useState<Partial<Record<LanguageCode, PxDict>>>({});
  useEffect(() => {
    let live = true;
    if (language !== "en" && !loaded[language]) LOADERS[language]?.().then((m) => { if (live) setLoaded((x) => ({ ...x, [language]: m.default })); }).catch(() => undefined);
    return () => { live = false; };
  }, [language, loaded]);
  const dict = language === "en" || !loaded[language] ? { lang: "en" as LanguageCode, d: en } : { lang: language, d: loaded[language]! };
  const t = (key: PxKey, vars?: Record<string, string | number>) => fill(dict.d[key] ?? en[key], vars);
  return { t, lang: dict.lang, dir: dict.lang === "ur" ? ("rtl" as const) : ("ltr" as const) };
}
