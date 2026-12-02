import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { Page, Table, when } from "@/components/console/ui";
import { ConsoleAction, CODE } from "@/components/console/ConsoleAction";
import { pendingActions } from "@/lib/platform/views";

export default async function Approvals() {
  const me = await consoleOrRedirect();
  const pending = await pendingActions();
  return (
    <Page title="Approvals" intro="Dangerous actions wait here for a second owner or admin. With only one owner, an action runs 24 hours after it was requested unless cancelled; everyone with console access was emailed.">
      <Table caption="Pending dangerous actions" columns={["Action", "Details", "Reason", "Requested", "Runs automatically", ""]} rows={pending.map((p) => [
        p.kind, JSON.stringify(p.params), p.reason, when(p.requestedAt), p.executeAfter ? when(p.executeAfter) : "No",
        <div key={p.id} className="space-y-2">
          {may(me.role, "APPROVE") && p.requestedByUserId !== me.userId ? <ConsoleAction op="dangerous.approve" label="Approve" danger fixed={{ id: p.id }} fields={[CODE]} /> : null}
          {may(me.role, "SUPPORT") || p.requestedByUserId === me.userId ? <ConsoleAction op="dangerous.cancel" label="Cancel" fixed={{ id: p.id }} /> : null}
        </div>,
      ])} empty="Nothing waiting." />
    </Page>
  );
}
