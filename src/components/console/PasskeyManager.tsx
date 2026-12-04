"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { act, createPasskey } from "./webauthnClient";
import { btn, input } from "./ds";

/** Command centre §16.3: add, rename and revoke one's own passkeys and security keys. Adding or revoking needs a fresh
 *  authenticator code. Owners and admins only (the server checks it too). */
export function PasskeyManager({ keys, canHold }: { keys: { id: string; name: string; createdAt: string; lastUsedAt: string | null }[]; canHold: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg(null);
    const o = await act({ op: "passkey.options", code });
    if (!o.ok) { setBusy(false); setMsg({ ok: false, text: String(o.data.error ?? "Refused.") }); return; }
    let r;
    try { r = await createPasskey(o.data.publicKey as Parameters<typeof createPasskey>[0]); }
    catch { setBusy(false); setMsg({ ok: false, text: "The key wasn't added: the browser's request was cancelled or isn't supported here." }); return; }
    const done = await act({ op: "passkey.add", challengeId: o.data.challengeId, name: name || "Security key", ...r });
    setBusy(false);
    setMsg(done.ok ? { ok: true, text: `Added “${String((done.data as { name?: string }).name)}”.` } : { ok: false, text: String(done.data.error ?? "Refused.") });
    if (done.ok) { setName(""); setCode(""); router.refresh(); }
  }
  async function revoke(id: string) {
    const c = window.prompt("Authenticator code to revoke this key:");
    if (!c) return;
    const r = await act({ op: "passkey.revoke", id, code: c });
    setMsg(r.ok ? { ok: true, text: "Revoked." } : { ok: false, text: String(r.data.error ?? "Refused.") });
    router.refresh();
  }
  async function rename(id: string, current: string) {
    const n = window.prompt("New name:", current);
    if (!n) return;
    const r = await act({ op: "passkey.rename", id, name: n });
    setMsg(r.ok ? { ok: true, text: "Renamed." } : { ok: false, text: String(r.data.error ?? "Refused.") });
    router.refresh();
  }
  return (
    <div className="space-y-4">
      <ul className="divide-y divide-cc-line rounded-lg border border-cc-line bg-cc-surface" aria-label="Your keys" data-testid="passkey-list">
        {keys.length ? keys.map((k) => (
          <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <div><p className="text-sm font-medium text-cc-ink">{k.name}</p><p className="text-xs text-cc-ink-3">Added {k.createdAt.slice(0, 10)} · last used {k.lastUsedAt ? k.lastUsedAt.slice(0, 16).replace("T", " ") : "never"}</p></div>
            {canHold ? <div className="flex gap-2"><button type="button" className={btn.secondary} onClick={() => rename(k.id, k.name)}>Rename<span className="sr-only"> {k.name}</span></button><button type="button" className={btn.danger} onClick={() => revoke(k.id)}>Revoke<span className="sr-only"> {k.name}</span></button></div> : null}
          </li>
        )) : <li className="px-4 py-6 text-center text-sm text-cc-ink-2">No keys yet.</li>}
      </ul>
      {canHold ? (
        <form onSubmit={add} aria-label="Add a passkey or security key" className="flex flex-wrap items-end gap-3 rounded-lg border border-cc-line bg-cc-surface p-4">
          <label className="flex flex-col text-xs text-cc-ink-2">Name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. YubiKey (office safe)" maxLength={60} className={`mt-1 w-56 ${input}`} /></label>
          <label className="flex flex-col text-xs text-cc-ink-2">Authenticator code<input value={code} onChange={(e) => setCode(e.target.value)} required inputMode="numeric" autoComplete="one-time-code" type="password" className={`mt-1 w-40 ${input}`} /></label>
          <button type="submit" disabled={busy} className={btn.primary}>{busy ? "Waiting for the key…" : "Add a key"}</button>
          {msg ? <p role="status" className={`w-full text-xs ${msg.ok ? "text-cc-good" : "text-cc-bad"}`}>{msg.text}</p> : null}
        </form>
      ) : msg ? <p role="status" className="text-xs">{msg.text}</p> : null}
    </div>
  );
}
