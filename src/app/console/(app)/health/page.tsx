import { consoleOrRedirect } from "@/lib/platform/page";
import { Card, Page, Stats, Table, when } from "@/components/console/ui";
import { health } from "@/lib/platform/views";

export default async function Health() {
  await consoleOrRedirect();
  const h = await health();
  return (
    <Page title="System health" intro="The event outbox, dead letters (metadata only), the database and the latest performance budgets.">
      <Stats items={[...Object.entries(h.outbox).map(([k, v]) => ({ label: `Events ${k.toLowerCase()}`, value: v })), { label: "Oldest waiting (s)", value: h.oldestWaitingSeconds }, { label: "Database (MB)", value: Math.round(h.databaseBytes / 1e6) }]} />
      <Card title="Lanes"><Table caption="Lanes" columns={["Lane", "Waiting", "Oldest"]} rows={h.lanes.map((l) => [l.lane, l.waiting, when(l.oldest)])} empty="Nothing waiting." /></Card>
      <Card title="Dead-lettered events"><Table caption="Dead letters" columns={["Event", "Attempts", "Error code", "Created"]} rows={h.deadLettered.map((d) => [d.eventType, d.attemptCount, d.lastErrorCode ?? "—", when(d.createdAt)])} empty="None." /></Card>
      <Card title="Performance budgets (latest run)">{h.perfBudgets.length ? <ul className="space-y-1 text-sm">{h.perfBudgets.map((l, i) => <li key={i}>{l}</li>)}</ul> : <p className="text-sm text-slate-600">No performance report on this server.</p>}</Card>
    </Page>
  );
}
