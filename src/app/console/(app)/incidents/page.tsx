import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Card, Page, when } from "@/components/console/ui";
import { ConsoleAction } from "@/components/console/ConsoleAction";
import { incidents } from "@/lib/platform/views";

export default async function Incidents() {
  const me = await consoleOrRedirect();
  const list = await incidents();
  const change = may(me.role, "CHANGE");
  return (
    <Page title="Incidents" intro="Declare an incident and keep its timeline (later the post-mortem). The AI kill switch and maintenance mode are on Switches and settings.">
      {change ? <Card title="Declare an incident"><ConsoleAction op="incident.declare" label="Declare" danger fields={[{ name: "title", label: "Title" }, { name: "severity", label: "Severity", type: "select", options: ["SEV1", "SEV2", "SEV3"] }]} /></Card> : null}
      {list.map((x) => (
        <Card key={x.id} title={`${x.severity} · ${x.title} · ${x.status}`}>
          <ol className="space-y-1 text-sm">{x.entries.map((e) => <li key={e.id}><span className="text-slate-600">{when(e.at)}</span> {e.text}</li>)}</ol>
          {change && x.status === "OPEN" ? <div className="mt-3 space-y-2">
            <ConsoleAction op="incident.entry" label="Add to timeline" fixed={{ incidentId: x.id }} fields={[{ name: "text", label: "Entry" }]} />
            <ConsoleAction op="incident.entry" label="Resolve" fixed={{ incidentId: x.id, resolve: true }} fields={[{ name: "text", label: "Resolution" }]} />
          </div> : null}
        </Card>
      ))}
      {!list.length ? <p className="text-sm text-slate-600">No incidents.</p> : null}
    </Page>
  );
}
