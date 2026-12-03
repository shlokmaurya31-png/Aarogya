import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Card, Page, Stats, Table, when } from "@/components/console/ui";
import { ConsoleAction } from "@/components/console/ConsoleAction";
import { security } from "@/lib/platform/views";
import { securityPosture } from "@/lib/platform/securityPosture";
import { parseRange } from "@/lib/platform/metrics/query";
import { RangeBar } from "@/components/console/metrics";
import { SecurityPostureView } from "@/components/console/SecurityPostureView";

export default async function Security({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q);
  const [s, posture] = await Promise.all([security({ action: q.action }), securityPosture(range)]);
  return (
    <Page title="Security posture" intro="Authenticator and passkey coverage, sessions, rate limits, access requests and break-glass, ASVS, waivers, ZAP and keys; then sign-in failures, console sessions and the append-only audit log.">
      <RangeBar path="/console/security" range={range} filters={{}} />
      <SecurityPostureView p={posture} />
      <Stats items={[{ label: "ASVS pass", value: s.asvs?.pass ?? "—" }, { label: "ASVS fail", value: s.asvs?.fail ?? "—" }, ...Object.entries(s.failures7d).map(([k, v]) => ({ label: `${k} (7 days)`, value: v }))]} />
      <Card title="Failed sign-ins (24 hours)">
        {s.failedSignIns.alerts.length ? (
          <p role="alert" data-testid="failed-signin-alert" className="mb-3 rounded bg-cc-bad px-3 py-2 text-sm font-semibold text-cc-surface">
            {s.failedSignIns.alerts.length} alert{s.failedSignIns.alerts.length === 1 ? "" : "s"}: {s.failedSignIns.alerts.map((a) => `${a.kind === "ACCOUNT" ? "account" : "address"} ${a.who} (${a.count} in ${s.failedSignIns.thresholds.windowMinutes} min)`).join("; ")}
          </p>
        ) : <p className="mb-3 text-sm text-cc-ink-2">No account or address over its line ({s.failedSignIns.thresholds.perAccount} per account, {s.failedSignIns.thresholds.perAddress} per address, in {s.failedSignIns.thresholds.windowMinutes} minutes).</p>}
        <Stats items={[...Object.entries(s.failedSignIns.last24h.bySurface).map(([k, v]) => ({ label: k.toLowerCase(), value: v })), ...Object.entries(s.failedSignIns.last24h.byReason).map(([k, v]) => ({ label: k.toLowerCase().replace(/_/g, " "), value: v }))]} />
        <Table caption="Recent failed sign-ins" columns={["When", "Where", "Why", "Account", "Address", "Browser"]} rows={s.failedSignIns.recent.map((r) => [when(r.at), r.surface.toLowerCase(), r.reason.toLowerCase().replace(/_/g, " "), r.account, r.ip, (r.userAgent ?? "—").slice(0, 60)])} />
      </Card>
      <Card title="Console sessions"><Table caption="Console sessions" columns={["Member", "Device", "Signed in", "Last active", ""]} rows={s.consoleSessions.map((x) => [x.email, x.device ?? "—", when(x.signedInAt), when(x.lastActiveAt),
        may(me.role, "CHANGE") ? <ConsoleAction key={x.id} op="session.revoke" label="End session" fixed={{ sessionId: x.id }} /> : "—"])} /></Card>
      <Card title="Audit log">
        <form className="mb-3 flex gap-2" role="search"><label className="text-xs text-cc-ink-2">Action contains<input name="action" defaultValue={q.action ?? ""} className="ml-2 rounded border border-cc-line-strong px-2 py-1 text-sm" /></label><button className="rounded bg-cc-accent px-3 py-1 text-sm text-cc-accent-ink">Search</button></form>
        <Table caption="Audit log" columns={["When", "Actor", "Role", "Action", "Target", "Outcome", "Reason"]} rows={s.audit.map((r) => [when(r.at), r.actorUserId ?? "system", r.actorRole ?? "—", r.action, r.targetType ? `${r.targetType} ${r.targetId ?? ""}` : "—", r.outcome, r.reason ?? "—"])} />
      </Card>
    </Page>
  );
}
