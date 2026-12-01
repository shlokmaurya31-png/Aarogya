import { consoleOrRedirect } from "@/lib/platform/page";
import { Card, Page, Stats, Table, money, when } from "@/components/console/ui";
import { overview, pendingActions } from "@/lib/platform/views";

export default async function Overview() {
  await consoleOrRedirect();
  const [o, pending] = await Promise.all([overview(), pendingActions()]);
  const sum = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + b, 0);
  return (
    <Page title="Overview" intro="The whole platform at a glance. Patients appear only as counts.">
      <Stats items={[
        { label: "Organisations", value: sum(o.organizations) }, { label: "Facilities", value: o.facilities }, { label: "Doctors", value: sum(o.doctors) },
        { label: "Hospital staff", value: o.staff }, { label: "Persons", value: sum(o.persons) }, { label: "Active accounts (7 days)", value: o.activeAccounts7d },
        { label: "AI cost today", value: money(o.aiCostUsd.today) }, { label: "AI cost this month", value: money(o.aiCostUsd.month) },
        { label: "Events waiting", value: o.health.outboxWaiting }, { label: "Dead-lettered events", value: o.health.deadLettered },
        { label: "Pending approvals", value: o.alerts.pendingDangerousActions }, { label: "Open incidents", value: o.alerts.openIncidents },
      ]} />
      <Card title="Sign-ups by week (persons)"><Table caption="Sign-ups by week" columns={["Week", "New persons"]} rows={o.signUpsByWeek.map((w) => [w.week, w.persons])} /></Card>
      <Card title="Doctors by verification status"><Table caption="Doctors by status" columns={["Status", "Doctors"]} rows={Object.entries(o.doctors).map(([k, v]) => [k, v])} /></Card>
      <Card title="Waiting for approval"><Table caption="Pending dangerous actions" columns={["Action", "Requested", "Runs automatically"]} rows={pending.map((p) => [p.kind, when(p.requestedAt), p.executeAfter ? when(p.executeAfter) : "Needs a second approver"])} empty="Nothing waiting." /></Card>
    </Page>
  );
}
