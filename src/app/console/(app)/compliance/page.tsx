import { consoleOrRedirect } from "@/lib/platform/page";
import { Card, Page, Stats, Table } from "@/components/console/ui";
import { compliance } from "@/lib/platform/views";
import { complianceCc } from "@/lib/platform/complianceCc";
import { Badge, Grid, KpiRow, KpiTile, Section, PendingState } from "@/components/console/ds";
import { DataTable } from "@/components/console/ds/DataTable";
import { Breakdown } from "@/components/console/metrics";

export default async function Compliance() {
  await consoleOrRedirect();
  const [c, cc] = await Promise.all([compliance(), complianceCc()]);
  return (
    <Page title="Compliance" intro="The launch trackers (checklist, clinical sign-off, native-speaker review, legal, external applications), data-subject requests and their ageing, retention jobs, the last restore drill, and consent as aggregates only.">
      <KpiRow label="Compliance key figures">
        <KpiTile label="Blocking items open" value={cc.trackers.reduce((a, t) => a + t.blockingOpen, 0)} goodWhen="down" href="/console/launch" testId="compliance-blocking" />
        <KpiTile label="Items overdue" value={cc.trackers.reduce((a, t) => a + t.overdue, 0)} goodWhen="down" href="/console/launch" />
        <KpiTile label="Data-subject requests open" value={cc.dsr.total} goodWhen="down" />
        <KpiTile label="Closures purged (30 days)" value={Number(cc.retention["closures.purged"] ?? 0)} hint={`${cc.retention.ticks} ticks`} />
        <KpiTile label="AI text cleared (30 days)" value={Number(cc.retention["aiInteractions.textPurged"] ?? 0)} />
        <KpiTile label="Last restore drill" value={cc.restoreDrill ? (cc.restoreDrill.at ? cc.restoreDrill.at.toISOString().slice(0, 10) : "local only") : "none"} state={cc.restoreDrill ? undefined : "pending"} />
      </KpiRow>
      <Grid>
        <Section title="Launch trackers" description="Done or waived, of all items; blocking items still open; overdue">
          <DataTable caption="Launch trackers" columns={[{ key: "t", label: "Tracker" }, { key: "p", label: "Done %", numeric: true }, { key: "n", label: "Items", numeric: true }, { key: "b", label: "Blocking open", numeric: true }, { key: "o", label: "Overdue", numeric: true }]}
            rows={cc.trackers.map((t) => ({ id: t.tracker, href: "/console/launch", cells: { t: t.label, p: t.pct, n: t.items, b: t.blockingOpen, o: t.overdue } }))} empty="No trackers yet: Launch readiness → Sync from the docs." />
        </Section>
        <Section title="Data-subject requests by age" description="Against the 30-day deadline (account closures today; access and correction requests once that flow exists)"><Breakdown caption="Data-subject requests by age" dim="Age" data={cc.dsr} /></Section>
        <Section title="Retention jobs (30 days)" description="What the tick's retention steps removed, from the job history">
          <DataTable caption="Retention" columns={[{ key: "k", label: "Step" }, { key: "n", label: "Removed", numeric: true }]} rows={Object.entries(cc.retention).filter(([k]) => k !== "ticks").map(([k, n]) => ({ id: k, cells: { k, n: Number(n) } }))} />
        </Section>
        <Section title="Last restore drill" description="docs/BACKUP_AND_RECOVERY.md §6; record each production drill as a Restore drills item, marked done, with its evidence">
          {cc.restoreDrill ? <p className="text-sm text-cc-ink"><Badge tone="good">recorded</Badge> {cc.restoreDrill.at ? cc.restoreDrill.at.toISOString().slice(0, 10) : ""} ({cc.restoreDrill.source}){cc.restoreDrill.evidence ? <> · <a className="text-cc-accent underline" href={cc.restoreDrill.evidence}>evidence</a></> : null}</p>
            : <PendingState what="No restore drill recorded" how="Run npm run dr:drill locally (or the Supabase restore rehearsal) and record it under Launch readiness." />}
        </Section>
      </Grid>
      <Stats items={[{ label: "Closures in grace", value: c.closuresPending }]} />
      <Card title="Pre-launch checklist (blocking real data first)"><Table caption="Pre-launch checklist" columns={["#", "Item", "Owner", "Status"]} rows={c.preLaunch.map((r) => [r.n, r.item, r.owner, r.status])} /></Card>
      <Card title="Data-subject requests"><Table caption="Data-subject requests" columns={["Type", "Status", "Count"]} rows={(c.dataSubjectRequests as { requestType: string; status: string; _count: number }[]).map((r) => [r.requestType, r.status, r._count])} empty="None open. (Access and correction requests have no flow yet: design doc, open question 3.)" /></Card>
      <Card title="Consent (aggregates)"><Table caption="Consent decisions" columns={["Purpose: decision", "Persons (under 5 shown as <5)"]} rows={c.consents.map((r) => [r.purpose, String(r.count)])} /></Card>
    </Page>
  );
}
