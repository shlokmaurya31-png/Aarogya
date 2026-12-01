import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Card, Page, Stats, Table, when } from "@/components/console/ui";
import { ConsoleAction } from "@/components/console/ConsoleAction";
import { security } from "@/lib/platform/views";

export default async function Security({ searchParams }: { searchParams: Promise<{ action?: string }> }) {
  const me = await consoleOrRedirect();
  const q = await searchParams;
  const s = await security({ action: q.action });
  return (
    <Page title="Security" intro="The platform audit log (append-only, even for owners), console sessions, sign-in failures and the ASVS status.">
      <Stats items={[{ label: "ASVS pass", value: s.asvs?.pass ?? "—" }, { label: "ASVS fail", value: s.asvs?.fail ?? "—" }, ...Object.entries(s.failures7d).map(([k, v]) => ({ label: `${k} (7 days)`, value: v }))]} />
      <Card title="Console sessions"><Table caption="Console sessions" columns={["Member", "Device", "Signed in", "Last active", ""]} rows={s.consoleSessions.map((x) => [x.email, x.device ?? "—", when(x.signedInAt), when(x.lastActiveAt),
        may(me.role, "CHANGE") ? <ConsoleAction key={x.id} op="session.revoke" label="End session" fixed={{ sessionId: x.id }} /> : "—"])} /></Card>
      <Card title="Audit log">
        <form className="mb-3 flex gap-2" role="search"><label className="text-xs text-slate-700">Action contains<input name="action" defaultValue={q.action ?? ""} className="ml-2 rounded border border-slate-300 px-2 py-1 text-sm" /></label><button className="rounded bg-slate-800 px-3 py-1 text-sm text-white">Search</button></form>
        <Table caption="Audit log" columns={["When", "Actor", "Role", "Action", "Target", "Outcome", "Reason"]} rows={s.audit.map((r) => [when(r.at), r.actorUserId ?? "system", r.actorRole ?? "—", r.action, r.targetType ? `${r.targetType} ${r.targetId ?? ""}` : "—", r.outcome, r.reason ?? "—"])} />
      </Card>
    </Page>
  );
}
