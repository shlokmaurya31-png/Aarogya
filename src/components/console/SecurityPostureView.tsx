import type { securityPosture } from "@/lib/platform/securityPosture";
import { Badge, Grid, KpiRow, KpiTile, PendingState, Section } from "./ds";
import { ChartCard } from "./ds/ChartCard";
import { DataTable } from "./ds/DataTable";
import { Breakdown } from "./metrics";

/** Command centre §18.5: the security posture (counts and states only). */
export function SecurityPostureView({ p }: { p: Awaited<ReturnType<typeof securityPosture>> }) {
  const oldKeys = p.keys.versions.filter((v) => v.version !== p.keys.current);
  return (
    <div className="space-y-4" data-testid="security-posture">
      <KpiRow label="Security posture">
        <KpiTile label="ASVS pass / fail" value={p.asvs ? `${p.asvs.pass} / ${p.asvs.fail}` : "pending"} hint={p.asvs ? `${p.asvs.na} not applicable` : undefined} />
        <KpiTile label="Waivers due ≤ 30 days" value={p.waivers.filter((w) => w.daysLeft <= 30).length} goodWhen="down" />
        <KpiTile label="Console members with a key" value={p.passkeys.reduce((a, r) => a + r.withKey, 0)} hint={`of ${p.passkeys.reduce((a, r) => a + r.members, 0)}; ${p.passkeys.reduce((a, r) => a + r.withTwo, 0)} with two`} />
        <KpiTile label="Rate-limit refusals (7 days)" value={p.hits.byPrefix.reduce((a, h) => a + h.hits, 0)} goodWhen="down" />
        <KpiTile label="Authenticators on an old key" value={oldKeys.reduce((a, v) => a + v.authenticators, 0)} goodWhen="down" hint={`current ${p.keys.current}`} />
        <KpiTile label="Latest CI run" value={p.ciRun ? p.ciRun.status.toLowerCase() : "pending"} hint={p.ciRun ? p.ciRun.name : "no GitHub token"} />
      </KpiRow>
      <Grid>
        <Section title="Authenticator coverage by role" description="Accounts with an authenticator on, by role (suppressed under 5)"><Breakdown caption="Authenticator on, by role" dim="Role" data={p.mfaOn} /></Section>
        <Section title="Without an authenticator, by role"><Breakdown caption="Authenticator off, by role" dim="Role" data={p.mfaOff} /></Section>
        <Section title="Passkeys and security keys (console)" description="Console members by role: with a key, with two (recommended)">
          <DataTable caption="Passkey coverage" columns={[{ key: "r", label: "Role" }, { key: "m", label: "Members", numeric: true }, { key: "k", label: "With a key", numeric: true }, { key: "t", label: "With two", numeric: true }]} rows={p.passkeys.map((x) => ({ id: x.role, cells: { r: x.role.replace("PLATFORM_", "").toLowerCase(), m: x.members, k: x.withKey, t: x.withTwo } }))} />
        </Section>
        <Section title="Active sessions by role" description="Sessions seen in the 12 hours before the end of the range"><Breakdown caption="Active sessions by role" dim="Role" data={p.sessions} /></Section>
        <Section title="Access requests" description="Patients' record-access requests by outcome"><Breakdown caption="Access requests" dim="Status" data={p.access} /></Section>
        <Section title="Break-glass" description="Emergency access by status"><Breakdown caption="Break-glass" dim="Status" data={p.breakGlass} /></Section>
        <Section title="Failed sign-ins by surface (range)"><Breakdown caption="Failed sign-ins by surface" dim="Surface" data={p.failed} /></Section>
        <ChartCard title="Rate-limit refusals per day" kind="bar" data={p.hits.perDay} series={[{ key: "value", label: "Refusals" }]} />
      </Grid>
      <Grid>
        <Section title="Rate-limit refusals by limit (7 days)" description="By the limiter's prefix only (never the address or account)">
          <DataTable caption="Rate-limit refusals" columns={[{ key: "p", label: "Limit" }, { key: "h", label: "Refusals", numeric: true }]} rows={p.hits.byPrefix.map((h) => ({ id: h.prefix, cells: { p: h.prefix, h: h.hits } }))} empty="No refusals in 7 days." />
        </Section>
        <Section title="Keys in use" description="Authenticators per MFA encryption key version; other keys only as set or not set">
          <DataTable caption="MFA key versions" columns={[{ key: "v", label: "Version" }, { key: "n", label: "Authenticators", numeric: true }, { key: "s", label: "In use since" }]} rows={p.keys.versions.map((v) => ({ id: v.version, cells: { v: `${v.version}${v.version === p.keys.current ? " (current)" : ""}`, n: v.authenticators, s: v.inUseSince } }))} empty="No authenticators yet." />
          <p className="mt-2 text-xs text-cc-ink-2">Keys configured: {p.keys.keysSet.join(", ") || "none"} · {p.keys.others.map((o) => `${o.name} ${o.set ? "set" : "not set"}`).join(" · ")}</p>
        </Section>
      </Grid>
      <Grid>
        <Section title="ASVS fails" description="Every one must be fixed before real patient data (pre-launch checklist item 8)">
          {p.asvs ? <DataTable caption="ASVS fails" columns={[{ key: "id", label: "ASVS" }, { key: "g", label: "Gap" }, { key: "o", label: "Owner" }, { key: "b", label: "By" }]} rows={p.asvs.fails.map((f) => ({ id: f.id, cells: { id: f.id, g: f.gap, o: f.owner, b: f.by } }))} /> : <PendingState what="The ASVS checklist isn't deployed with this build" how="docs/SECURITY_CHECKLIST.md is read at runtime." />}
        </Section>
        <Section title="Dependency audit, secret scan and ZAP" description="npm audit waivers with their review dates; CI runs the audit and the secret scan on every PR; the ZAP triage">
          <ul className="space-y-1 text-sm">{p.waivers.map((w) => <li key={w.package} className="flex justify-between gap-2"><span>{w.package} <span className="text-xs text-cc-ink-3">({w.severity}, {w.advisories} advisories, {w.owner})</span></span><Badge tone={w.daysLeft < 0 ? "bad" : w.daysLeft <= 30 ? "warn" : "neutral"}>review {w.reviewBy}</Badge></li>)}</ul>
          {p.zap ? <p className="mt-3 text-sm text-cc-ink">ZAP baseline triage: {p.zap.alerts} alerts — {p.zap.byDecision.map((d) => `${d.n} ${d.decision.toLowerCase()}`).join(", ")}.</p> : null}
          <p className="mt-1 text-xs text-cc-ink-3">{p.ciRun ? `Latest CI run: ${p.ciRun.name}, ${p.ciRun.status.toLowerCase()}.` : "Live CI status is pending a read-only GITHUB_TOKEN."}</p>
        </Section>
      </Grid>
    </div>
  );
}
