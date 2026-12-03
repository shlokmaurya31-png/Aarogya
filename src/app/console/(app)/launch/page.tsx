import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { prisma } from "@/lib/db";
import { Card, Page, Stats, Table } from "@/components/console/ui";
import { ConsoleAction } from "@/components/console/ConsoleAction";
import { LAUNCH_STATUSES } from "@/lib/platform/console2";

/** Console 2 (§14 h): launch readiness trackers; owners and admins edit, every edit audited. */
const TRACKERS: [string, string][] = [["CHECKLIST", "Pre-launch checklist"], ["ASVS", "ASVS fails"], ["CLINICAL_SIGNOFF", "Clinical sign-off"], ["NATIVE_REVIEW", "Native-speaker review"], ["LEGAL", "Legal review"], ["EXTERNAL", "External applications"], ["REAL_PROVIDER", "Real-provider plan"]];
export default async function Launch() {
  const me = await consoleOrRedirect();
  const items = await prisma.launchItem.findMany({ orderBy: [{ tracker: "asc" }, { key: "asc" }] });
  const change = may(me.role, "CHANGE");
  const blocking = items.filter((i) => i.blocking && !["DONE", "WAIVED"].includes(i.status));
  return (
    <Page title="Launch readiness" intro="Every tracker that stands between today and real patients. Owners and admins update items; every change is audited.">
      <Stats items={[{ label: "Blocking launch", value: blocking.length }, { label: "Done", value: items.filter((i) => i.status === "DONE").length }, { label: "Items", value: items.length }]} />
      {change ? <ConsoleAction op="launch.sync" label="Add missing items from the docs" /> : null}
      {TRACKERS.map(([t, title]) => {
        const rows = items.filter((i) => i.tracker === t);
        const pct = rows.length ? Math.round(rows.reduce((a, i) => a + (i.status === "DONE" ? 100 : i.progress), 0) / rows.length) : 0;
        return (
          <Card key={t} title={`${title} · ${pct}%`}>
            <Table caption={title} columns={["Item", "Status", "Owner", "Due", "Blocking", "Progress", "Evidence", ""]} rows={rows.map((i) => [i.title, <span key="s" data-testid={`launch-status-${i.key}`}>{i.status.toLowerCase().replace("_", " ")}</span>, i.ownerLabel ?? "—", i.dueAt ? i.dueAt.toISOString().slice(0, 10) : "—", i.blocking ? "yes" : "no", `${i.progress}%`, i.evidenceUrl ?? "—",
              change ? <ConsoleAction key={i.id} op="launch.update" label="Update" fixed={{ id: i.id }} fields={[{ name: "status", label: "Status", type: "select", required: false, options: [i.status, ...LAUNCH_STATUSES.filter((s) => s !== i.status)] }, { name: "ownerLabel", label: "Owner", required: false }, { name: "dueAt", label: "Due (YYYY-MM-DD)", required: false }, { name: "progress", label: "Progress %", required: false }, { name: "evidenceUrl", label: "Evidence link", required: false }]} /> : "—"])} empty="None yet: add them from the docs." />
          </Card>
        );
      })}
    </Page>
  );
}
