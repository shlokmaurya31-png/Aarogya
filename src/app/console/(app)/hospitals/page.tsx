import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Card, Page, Table, when } from "@/components/console/ui";
import { ConsoleAction, CODE, REASON } from "@/components/console/ConsoleAction";
import { hospitals } from "@/lib/platform/views";

export default async function Hospitals() {
  const me = await consoleOrRedirect();
  const h = await hospitals();
  const change = may(me.role, "CHANGE"), approve = may(me.role, "APPROVE");
  return (
    <Page title="Hospitals and facilities" intro="Onboarding, status and settings. Suspension, offboarding, time-zone changes and external knowledge need two people.">
      <Table caption="Organisations" columns={["Organisation", "Status", "Facilities", "Payments", ""]} rows={h.organizations.map((o) => [
        <span key="n"><a href={`/console/hospitals/${o.id}`} className="underline">{o.name}</a><br /><span className="text-xs text-slate-600 dark:text-slate-300">{o.slug ?? o.id}</span></span>, o.status,
        o.facilities.map((f) => `${f.name} (${f.timeZone})`).join("; "),
        o.facilities.map((f) => (f.payments?.enabled ? `${f.name}: connected (${f.payments.mode})` : `${f.name}: not connected`)).join("; "),
        approve ? <div key="a" className="space-y-2">
          <ConsoleAction op="dangerous.request" label="Suspend" danger fixed={{ kind: "ORG_SUSPEND", params: { organizationId: o.id } }} fields={[REASON, CODE]} />
          <ConsoleAction op="dangerous.request" label="Offboard" danger fixed={{ kind: "ORG_OFFBOARD", params: { organizationId: o.id } }} fields={[REASON, CODE]} />
          <ConsoleAction op="dangerous.request" label="Allow external knowledge" danger fixed={{ kind: "EXTERNAL_KNOWLEDGE_ON", params: { organizationId: o.id } }} fields={[REASON, CODE]} />
        </div> : "—",
      ])} />
      <Card title="AI per facility">
        <p className="mb-2 text-sm text-slate-700">Turn AI off for one facility at once (answers that need no model keep working). Back on only while the platform-wide switch is on. Audited, with an event.</p>
        <Table caption="AI per facility" columns={["Organisation", "Facility", "AI", ""]} rows={h.organizations.flatMap((o) => o.facilities.map((f) => [o.name, f.name, f.aiOn ? "on" : <strong key={f.id} className="text-red-800">off</strong>,
          change ? <ConsoleAction key={f.id} op="facility.ai" label={f.aiOn ? "Turn AI off" : "Turn AI back on"} danger={f.aiOn} fixed={{ facilityId: f.id, enabled: !f.aiOn }} fields={[REASON]} /> : "—"]))} />
      </Card>
      <Card title="Time-zone change requests">
        <Table caption="Time-zone requests" columns={["Facility", "To", "Requested", ""]} rows={h.timeZoneRequests.map((t) => [t.facilityId, t.toTimeZone, when(t.requestedAt),
          approve ? <div key={t.id} className="space-y-2">
            <ConsoleAction op="dangerous.request" label="Approve change" danger fixed={{ kind: "FACILITY_TIME_ZONE", params: { requestId: t.id, decision: "APPROVE", confirmFutureAppointments: true } }} fields={[REASON, CODE]} />
            <ConsoleAction op="dangerous.request" label="Reject" fixed={{ kind: "FACILITY_TIME_ZONE", params: { requestId: t.id, decision: "REJECT" } }} fields={[REASON, CODE]} />
          </div> : "—"])} empty="No requests." />
      </Card>
      {change ? <Card title="Onboard a hospital"><p className="mb-2 text-sm text-slate-600">Creates the organisation and its first facility, and invites its first hospital admin (src/lib/enterprise/provisioning.ts).</p>
        <ConsoleAction op="hospital.onboard" label="Onboard" fields={[{ name: "orgName", label: "Organisation name" }, { name: "orgSlug", label: "Organisation short name" }, { name: "facilityName", label: "First facility" }, { name: "facilitySlug", label: "Facility short name" }, { name: "adminEmail", label: "First hospital admin email" }]} /></Card> : null}
    </Page>
  );
}
