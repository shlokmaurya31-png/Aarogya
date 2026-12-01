import { consoleOrRedirect } from "@/lib/platform/page";
import { Card, Page, Table, yesNo } from "@/components/console/ui";
import { integrations } from "@/lib/platform/views";

export default async function Integrations() {
  await consoleOrRedirect();
  const i = await integrations();
  return (
    <Page title="Integrations" intro={i.note}>
      <Card title="Providers"><Table caption="Providers" columns={["Provider", "Configured", "Note"]} rows={i.providers.map((p) => [p.name, p.set ? "set" : "not set", p.note ?? "—"])} /></Card>
      <Card title="ABDM, HFR, HPR, NHCX"><Table caption="Interoperability" columns={["System", "Environment", "Enabled", "Facilities"]} rows={i.interop.map((r) => [r.system, r.environment, yesNo(r.enabled), r._count])} empty="No connections." /></Card>
      <Card title="Payments (Razorpay, per hospital)"><Table caption="Payment gateways" columns={["Mode", "Enabled", "Facilities"]} rows={i.payments.map((r) => [r.mode, yesNo(r.enabled), r._count])} empty="No hospital has connected payments." /></Card>
    </Page>
  );
}
