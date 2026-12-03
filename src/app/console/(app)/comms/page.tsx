import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { prisma } from "@/lib/db";
import { switchOn } from "@/lib/platform/switches";
import { Card, Page, Table, when } from "@/components/console/ui";
import { ConsoleAction, CODE, REASON } from "@/components/console/ConsoleAction";

/** Console 2 (§14 k): announcements to hospital admins (in-app and email); to every hospital is two-person. */
export default async function Comms() {
  const me = await consoleOrRedirect();
  const [list, maintenance] = await Promise.all([prisma.announcement.findMany({ orderBy: { createdAt: "desc" }, take: 100 }), switchOn("MAINTENANCE")]);
  const change = may(me.role, "CHANGE");
  return (
    <Page title="Communications" intro="Announcements to hospital administrators, in the app and by email. A draft first, with a preview; sending to every hospital needs a second approver. Maintenance notices only while maintenance mode is on.">
      {change ? <Card title="New announcement"><ConsoleAction op="announcement.draft" label="Save draft" fields={[{ name: "title", label: "Title" }, { name: "body", label: "Message" }, { name: "organizationIds", label: "Hospital ids, comma-separated (empty: every hospital)", required: false }, ...(maintenance ? [{ name: "maintenance", label: "Maintenance notice", type: "select" as const, options: ["no", "yes"] }] : [])]} /></Card> : null}
      {list.map((a) => (
        <Card key={a.id} title={`${a.title} · ${a.status.toLowerCase().replace("_", " ")}`}>
          <div className="mb-2 rounded border border-dashed border-slate-300 p-3 text-sm dark:border-slate-600" data-testid={`preview-${a.id}`}><p className="font-semibold">Preview: {a.title}</p><p className="whitespace-pre-wrap">{a.body}</p></div>
          <p className="mb-2 text-xs text-slate-600 dark:text-slate-300">To {a.audience === "ALL" ? "every hospital" : `${a.organizationIds.length} hospital(s)`}{a.maintenance ? " · maintenance notice" : ""} · drafted {when(a.createdAt)}{a.sentAt ? ` · sent ${when(a.sentAt)}` : ""}</p>
          {change && a.status === "DRAFT" ? (a.audience === "ALL"
            ? <ConsoleAction op="dangerous.request" label="Request sending to every hospital" danger fixed={{ kind: "ANNOUNCE_ALL", params: { announcementId: a.id } }} fields={[REASON, CODE]} />
            : <ConsoleAction op="announcement.send" label="Send" fixed={{ id: a.id }} />) : null}
        </Card>
      ))}
      {!list.length ? <p className="text-sm">No announcements yet.</p> : null}
      <Table caption="Sent" columns={["Sent", "Title", "To"]} rows={list.filter((a) => a.sentAt).map((a) => [when(a.sentAt), a.title, a.audience === "ALL" ? "every hospital" : `${a.organizationIds.length} hospital(s)`])} empty="Nothing sent yet." />
    </Page>
  );
}
