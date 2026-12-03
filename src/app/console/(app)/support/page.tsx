import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { prisma } from "@/lib/db";
import { Page, Table, when } from "@/components/console/ui";
import { ConsoleAction } from "@/components/console/ConsoleAction";

/** Hours open, and whether an open ticket is past its SLA. */
function ageOf(openedAt: Date, status: string, slaHours: number): string {
  const h = Math.round((new Date().getTime() - openedAt.getTime()) / 3_600_000);
  return `${h} h${["OPEN", "WAITING"].includes(status) && h > slaHours ? " · past SLA" : ""}`;
}

/** Console 2 (§14 j): internal tickets: by hospital or account id, never clinical content; SLA ageing. */
export default async function Support() {
  const me = await consoleOrRedirect();
  const tickets = await prisma.supportTicket.findMany({ orderBy: [{ status: "asc" }, { openedAt: "asc" }], take: 200, select: { id: true, subject: true, source: true, organizationId: true, accountId: true, status: true, tags: true, slaHours: true, openedAt: true } });
  const support = may(me.role, "SUPPORT");
  const age = (t: (typeof tickets)[number]) => ageOf(t.openedAt, t.status, t.slaHours);
  return (
    <Page title="Support" intro="Tickets from hospitals or patients, by account id only: never clinical content. For a patient account, use Patient accounts (exact id or full phone, with a reason).">
      {support ? <ConsoleAction op="ticket.create" label="New ticket" fields={[{ name: "subject", label: "Subject (no clinical details)" }, { name: "source", label: "From", type: "select", options: ["HOSPITAL", "PATIENT", "INTERNAL"] }, { name: "organizationId", label: "Hospital id", required: false }, { name: "accountId", label: "Account id", required: false }]} /> : null}
      <Table caption="Tickets" columns={["Opened", "Subject", "From", "Hospital", "Account", "Status", "Age", "Tags", ""]} rows={tickets.map((t) => [when(t.openedAt), t.subject, t.source.toLowerCase(), t.organizationId ? <a key="o" href={`/console/hospitals/${t.organizationId}`} className="underline">{t.organizationId}</a> : "—", t.accountId ?? "—", t.status.toLowerCase(), age(t), t.tags.join(", ") || "—",
        support ? <ConsoleAction key={t.id} op="ticket.update" label="Update" fixed={{ id: t.id }} fields={[{ name: "status", label: "Status", type: "select", options: [t.status, ...["OPEN", "WAITING", "RESOLVED", "CLOSED"].filter((s) => s !== t.status)] }, { name: "comment", label: "Comment (no clinical details)", required: false }]} /> : "—"])} empty="No tickets." />
    </Page>
  );
}
