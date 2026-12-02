import { consoleOrRedirect } from "@/lib/platform/page";
import { Card, Page, Stats, Table } from "@/components/console/ui";
import { compliance } from "@/lib/platform/views";

export default async function Compliance() {
  await consoleOrRedirect();
  const c = await compliance();
  return (
    <Page title="Compliance" intro="The pre-launch checklist, data-subject requests, closures pending, and consent as aggregates only.">
      <Stats items={[{ label: "Closures in grace", value: c.closuresPending }]} />
      <Card title="Pre-launch checklist (blocking real data first)"><Table caption="Pre-launch checklist" columns={["#", "Item", "Owner", "Status"]} rows={c.preLaunch.map((r) => [r.n, r.item, r.owner, r.status])} /></Card>
      <Card title="Data-subject requests"><Table caption="Data-subject requests" columns={["Type", "Status", "Count"]} rows={(c.dataSubjectRequests as { requestType: string; status: string; _count: number }[]).map((r) => [r.requestType, r.status, r._count])} empty="None open. (Access and correction requests have no flow yet: design doc, open question 3.)" /></Card>
      <Card title="Consent (aggregates)"><Table caption="Consent decisions" columns={["Purpose", "Decision", "Persons"]} rows={(c.consents as { purpose: string; decision: string; _count: number }[]).map((r) => [r.purpose, r.decision, r._count])} /></Card>
    </Page>
  );
}
