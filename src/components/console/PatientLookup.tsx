"use client";
import { useState } from "react";
import { ConsoleAction, REASON } from "./ConsoleAction";

/**
 * Platform console, patient accounts (support): look up one account by its exact person id or full phone number, with a
 * typed reason (audited). Shows account status only: the phone masked, counts, closure dates. Never a record.
 */
type Account = { personId: string; status: string; phone: string | null; phoneVerified: boolean; accounts: number; links: number; householdMemberships: number; closedAt: string | null; purgeAfter: string | null; createdAt: string };

export function PatientLookup() {
  const [q, setQ] = useState({ personId: "", phone: "", reason: "" });
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  async function find(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    const r = await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "patient.lookup", ...(q.personId ? { personId: q.personId } : { phone: q.phone }), reason: q.reason }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setErr(d?.error ?? `Refused (${r.status}).`); setAccount(undefined); return; }
    setAccount(d.account ?? null);
  }
  const inGrace = account?.status === "CLOSED" && account.purgeAfter && new Date(account.purgeAfter) > new Date();
  return (
    <div className="space-y-4">
      <form onSubmit={find} className="flex flex-wrap items-end gap-2" aria-label="Look up a patient account">
        <label className="flex flex-col text-xs text-cc-ink-2">Exact person id<input value={q.personId} onChange={(e) => setQ({ ...q, personId: e.target.value })} className="mt-1 w-64 rounded border border-cc-line-strong px-2 py-1 text-sm" autoComplete="off" /></label>
        <span className="pb-1 text-xs text-cc-ink-2">or</span>
        <label className="flex flex-col text-xs text-cc-ink-2">Full phone number<input value={q.phone} onChange={(e) => setQ({ ...q, phone: e.target.value })} className="mt-1 w-44 rounded border border-cc-line-strong px-2 py-1 text-sm" autoComplete="off" inputMode="tel" /></label>
        <label className="flex flex-col text-xs text-cc-ink-2">Reason (audited)<input required value={q.reason} onChange={(e) => setQ({ ...q, reason: e.target.value })} className="mt-1 w-64 rounded border border-cc-line-strong px-2 py-1 text-sm" autoComplete="off" /></label>
        <button type="submit" className="rounded bg-cc-accent px-3 py-1.5 text-sm font-medium text-cc-accent-ink">Look up</button>
      </form>
      {err ? <p role="alert" className="text-sm text-cc-bad">{err}</p> : null}
      {account === null ? <p role="status" className="text-sm text-cc-ink-2">No account matches.</p> : null}
      {account ? (
        <div className="space-y-3 rounded-lg border border-cc-line bg-cc-surface p-4">
          <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            {([["Person id", account.personId], ["Status", account.status], ["Phone", account.phone ?? "—"], ["Phone verified", account.phoneVerified ? "Yes" : "No"], ["Sign-in accounts", account.accounts], ["Hospital links", account.links], ["Household memberships", account.householdMemberships], ["Closure grace ends", account.purgeAfter ?? "—"]] as const).map(([k, v]) => (
              <div key={k}><dt className="text-xs text-cc-ink-2">{k}</dt><dd className="font-medium text-cc-ink">{String(v)}</dd></div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-4">
            {account.status === "ACTIVE" ? <ConsoleAction op="patient.lock" label="Lock account" fixed={{ personId: account.personId, locked: true }} fields={[REASON]} /> : null}
            {account.status === "LOCKED" ? <ConsoleAction op="patient.lock" label="Unlock account" fixed={{ personId: account.personId, locked: false }} fields={[REASON]} /> : null}
            {inGrace ? <ConsoleAction op="patient.closure" label="Cancel closure" fixed={{ personId: account.personId, decision: "CANCEL" }} fields={[REASON]} /> : null}
            {inGrace ? <ConsoleAction op="patient.closure" label="Confirm closure now" danger fixed={{ personId: account.personId, decision: "CONFIRM" }} fields={[REASON]} /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
