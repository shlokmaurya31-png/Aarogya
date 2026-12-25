import type { LanguageCode } from "@/lib/i18nShell";
import type { SharedKey } from "./i18n/en";

/**
 * A shared record in words (docs/CONSENT_SHARING_DESIGN.md §8): every stored code, enum value and JSON key the view can
 * show becomes a label in the reader's language. Clinical text (a medicine, a diagnosis, a note) stays as written.
 * A value with no label of its own is still shown as plain words, never as the stored code.
 */
export type SharedDict = Record<SharedKey, string>;

const ALIAS: Record<string, string> = {
  "route.PO": "route.ORAL", "route.INTRAVENOUS": "route.IV", "route.INTRAMUSCULAR": "route.IM", "route.SUBCUTANEOUS": "route.SC", "route.SUBCUT": "route.SC",
  "route.INHALED": "route.INHALATION", "route.INTRANASAL": "route.NASAL",
  "freq.TID": "freq.TDS", "freq.PRN": "freq.SOS", "freq.QDS": "freq.QID",
  "freq.1-0-0": "freq.OD", "freq.0-0-1": "freq.HS", "freq.1-0-1": "freq.BD", "freq.1-1-1": "freq.TDS", "freq.1-1-1-1": "freq.QID",
  "form.TABLET": "form.TAB", "form.CAPSULE": "form.CAP", "form.SYP": "form.SYRUP",
  "key.TEXT": "key.NOTE", "key.S": "key.SUBJECTIVE", "key.O": "key.OBJECTIVE", "key.A": "key.ASSESSMENT", "key.P": "key.PLAN",
  "key.FOLLOWUP": "key.FOLLOW_UP", "key.DIAGNOSES": "key.DIAGNOSIS", "mod.X_RAY": "mod.XRAY", "mod.ULTRASOUND": "mod.USG",
};
const norm = (v: string) => v.trim().replace(/\.$/, "").replace(/([a-z])([A-Z])/g, "$1_$2").replace(/\s+/g, "_").toUpperCase();

/** A stored code as plain words ("PAIN_SCORE", "painScore" → "Pain score"); ordinary text is returned as written. */
export function plainWords(v: string): string {
  const s = v.trim();
  if (!/^[A-Za-z][A-Za-z0-9]*(_[A-Za-z0-9]+)+$/.test(s) && !/^[a-z]+([A-Z][a-z0-9]*)+$/.test(s)) return s;
  const w = s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export function labelOf(d: SharedDict, group: string, value: string | null | undefined): string {
  if (!value) return "";
  const k = `${group}.${norm(value)}`;
  return d[(ALIAS[k] ?? k) as SharedKey] ?? plainWords(value);
}

/** How often: a code alone, or codes inside the doctor's own words ("QID PRN, max 3g/day"). */
export function frequencyText(d: SharedDict, value: string | null | undefined): string {
  if (!value) return "";
  const whole = d[(ALIAS[`freq.${norm(value)}`] ?? `freq.${norm(value)}`) as SharedKey];
  return whole ?? plainWords(value).replace(/\b(OD|BD|TDS|TID|QID|QDS|HS|SOS|PRN|STAT|WEEKLY)\b/g, (c) => labelOf(d, "freq", c));
}

/** How often, for a doctor: in words, with the code they know in brackets ("twice a day (BD)"). */
export function frequencyForDoctor(d: SharedDict, value: string | null | undefined): string {
  const words = frequencyText(d, value);
  return !value || words === value ? words : `${words} (${value})`;
}

export function fillText(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** A date in the reader's language, on the India calendar, in Latin digits (as every value beside it). */
export function sharedDate(lang: LanguageCode, iso: string | null | undefined, withTime = false): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return new Intl.DateTimeFormat(`${lang}-IN-u-nu-latn`, { dateStyle: "medium", ...(withTime ? { timeStyle: "short" } : {}), timeZone: "Asia/Kolkata" }).format(at);
}

export interface ContentPart { label: string; text: string }
const RECORD_ID = /^(c[a-z0-9]{24}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22})$/;

function scalar(d: SharedDict, lang: LanguageCode, v: unknown): string {
  if (typeof v === "boolean") return d[v ? "ui.yes" : "ui.no"];
  if (typeof v === "number") return String(v);
  if (typeof v !== "string" || RECORD_ID.test(v)) return "";
  return /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v) ? sharedDate(lang, v) : plainWords(v);
}

/** A note's or discharge summary's free-form content as labelled parts. Record ids are left out: they say nothing to a reader. */
export function contentParts(d: SharedDict, lang: LanguageCode, content: unknown, label = ""): ContentPart[] {
  if (content === null || content === undefined) return [];
  if (Array.isArray(content)) {
    if (content.every((x) => typeof x !== "object" || x === null)) {
      const text = content.map((x) => scalar(d, lang, x)).filter(Boolean).join("; ");
      return text ? [{ label, text }] : [];
    }
    return content.flatMap((x) => contentParts(d, lang, x, label));
  }
  if (typeof content === "object") return Object.entries(content).flatMap(([k, v]) => contentParts(d, lang, v, labelOf(d, "key", k)));
  const text = scalar(d, lang, content);
  return text ? [{ label, text }] : [];
}
