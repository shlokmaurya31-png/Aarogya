import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { prisma } from "@/lib/db";
import { Card, Page, Table } from "@/components/console/ui";
import { ConsoleAction, CODE, REASON } from "@/components/console/ConsoleAction";

/** Console 2 (§14 m): per-hospital feature rollout, audited; a flag marked dangerous is two-person to turn on. */
export default async function Flags() {
  const me = await consoleOrRedirect();
  const [flags, orgs] = await Promise.all([prisma.featureFlag.findMany({ orderBy: { key: "asc" }, include: { facilities: true } }), prisma.organization.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })]);
  const change = may(me.role, "CHANGE");
  return (
    <Page title="Releases and flags" intro="Turn features on for chosen hospitals. Every change is audited; turning on a flag marked dangerous needs a second approver.">
      {change ? <Card title="Define a flag"><ConsoleAction op="flag.define" label="Save flag" fields={[{ name: "key", label: "Key (e.g. records.new-timeline)" }, { name: "description", label: "Description" }, { name: "dangerous", label: "Dangerous", type: "select", options: ["no", "yes"] }]} /></Card> : null}
      {flags.map((f) => (
        <Card key={f.key} title={`${f.key}${f.dangerous ? " · dangerous" : ""}`}>
          <p className="mb-2 text-sm">{f.description}</p>
          <Table caption={f.key} columns={["Hospital", "On", ""]} rows={orgs.map((o) => { const on = f.facilities.find((x) => x.organizationId === o.id)?.enabled ?? false; return [o.name, on ? "yes" : "no",
            !change ? "—" : on ? <ConsoleAction key={o.id} op="flag.set" label="Turn off" fixed={{ key: f.key, organizationId: o.id, enabled: false }} />
              : f.dangerous ? <ConsoleAction key={o.id} op="dangerous.request" label="Request turning on" danger fixed={{ kind: "FLAG_ON_DANGEROUS", params: { flagKey: f.key, organizationId: o.id } }} fields={[REASON, CODE]} />
              : <ConsoleAction key={o.id} op="flag.set" label="Turn on" fixed={{ key: f.key, organizationId: o.id, enabled: true }} />]; })} />
        </Card>
      ))}
      {!flags.length ? <p className="text-sm">No flags defined.</p> : null}
    </Page>
  );
}
