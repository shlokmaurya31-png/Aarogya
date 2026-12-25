import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Table, when } from "@/components/console/ui";
import { Badge, PageHeader } from "@/components/console/ds";
import { ConsoleAction, CODE } from "@/components/console/ConsoleAction";
import { pendingActions } from "@/lib/platform/views";

/** §4 and command centre §16.2: pending dangerous actions: two-person (a second owner or admin approves) or
 *  single-owner (passkey and code given; runs after 1 hour unless cancelled). */
export default async function Approvals() {
  const me = await consoleOrRedirect();
  const pending = await pendingActions();
  const left = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
  return (
    <div className="space-y-5">
      <PageHeader title="Approvals" intro="Dangerous actions wait here. With two or more owners or admins, a different one approves. With a single owner, a guarded action was confirmed with a passkey and an authenticator code and runs 1 hour after the request unless cancelled; the owner is emailed on request and again when it runs." />
      <Table caption="Pending dangerous actions" columns={["Action", "Mode", "Details", "Reason", "Requested", "Runs", ""]} rows={pending.map((p) => [
        p.kind,
        p.mode === "SINGLE_OWNER" ? <Badge key="m" tone="warn">single owner · passkey</Badge> : <Badge key="m" tone="info">two-person</Badge>,
        JSON.stringify(p.params), p.reason, when(p.requestedAt),
        p.executeAfter ? <span key="r" data-testid="runs-in">{when(p.executeAfter)} (in {left(p.minutesLeft ?? 0)})</span> : "on approval",
        <div key={p.id} className="space-y-2">
          {may(me.role, "APPROVE") && p.requestedByUserId !== me.userId ? <ConsoleAction op="dangerous.approve" label="Approve" danger fixed={{ id: p.id }} fields={[CODE]} /> : null}
          {may(me.role, "SUPPORT") || p.requestedByUserId === me.userId ? <ConsoleAction op="dangerous.cancel" label="Cancel" fixed={{ id: p.id }} /> : null}
        </div>,
      ])} empty="Nothing waiting." />
    </div>
  );
}
