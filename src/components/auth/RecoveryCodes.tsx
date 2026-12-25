"use client";
import { AUTHENTICATOR_TEXT } from "@/lib/auth/authenticatorText";
import { useDeviceLanguage } from "@/hooks/useDeviceLanguage";

/** Security wave 2: the recovery codes made with a first factor. They are shown only here, so nothing moves on until the person says they're saved. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const { lang, dir } = useDeviceLanguage();
  const w = AUTHENTICATOR_TEXT[lang];
  return (
    <section lang={lang} dir={dir} className="mt-4 space-y-3 text-sm" data-testid="recovery-codes">
      <h2 className="text-base font-semibold">{w.saveTitle}</h2>
      <p>{w.saveText}</p>
      <ul dir="ltr" className="grid grid-cols-2 gap-2 rounded border border-slate-300 bg-white p-3 font-mono text-slate-900">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <button type="button" onClick={onDone} className="min-h-11 w-full rounded bg-slate-800 px-3 py-2 font-medium text-white">{w.saved}</button>
    </section>
  );
}
