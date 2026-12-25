"use client";

/** Security wave 2: the recovery codes made with a first factor. They are shown only here, so nothing moves on until the person says they're saved. */
export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  return (
    <section className="mt-4 space-y-3 text-sm" data-testid="recovery-codes">
      <h2 className="text-base font-semibold">Save your recovery codes</h2>
      <p>Your authenticator app is on. If you lose your phone, each of these codes signs you in once. They are shown only now: write them down or put them in a password manager.</p>
      <ul className="grid grid-cols-2 gap-2 rounded border border-slate-300 bg-white p-3 font-mono text-slate-900">
        {codes.map((c) => <li key={c}>{c}</li>)}
      </ul>
      <button type="button" onClick={onDone} className="min-h-11 w-full rounded bg-slate-800 px-3 py-2 font-medium text-white">I&apos;ve saved them</button>
    </section>
  );
}
