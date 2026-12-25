"use client";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";

/** The language picker on the set-up pages: they open before any app screen that has one. */
export function AuthenticatorLanguage({ label, lang, onChange }: { label: string; lang: LanguageCode; onChange: (l: LanguageCode) => void }) {
  return (
    <select aria-label={label} value={lang} onChange={(e) => onChange(e.target.value as LanguageCode)} className="mb-3 min-h-10 rounded border border-slate-400 bg-white px-2 text-sm text-slate-900" data-testid="authenticator-language">
      {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.nativeLabel}</option>)}
    </select>
  );
}
