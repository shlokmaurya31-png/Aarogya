import Link from "next/link";
import { consoleOrRedirect } from "@/lib/platform/page";
import { notices } from "@/lib/platform/notifications";
import { getPrefs } from "@/lib/platform/prefs";
import { Badge, EmptyState, PageHeader, Section } from "@/components/console/ds";
import { when } from "@/components/console/ui";

/** Command centre §17.4: the notifications centre: alerts, pending dangerous actions, scheduled reports ready, waivers
 *  nearing expiry and checklist items due. Counts and console links only. */
const GROUPS = [["alert", "Alerts"], ["approval", "Pending dangerous actions"], ["report", "Scheduled reports ready"], ["waiver", "Waivers nearing expiry"], ["checklist", "Checklist items due"]] as const;
export default async function Notifications() {
  const me = await consoleOrRedirect();
  const [list, prefs] = await Promise.all([notices(), getPrefs(me.userId)]);
  const read = new Set(prefs.read);
  return (
    <div className="space-y-5">
      <PageHeader title="Notifications" intro="Everything that needs someone: alerts, dangerous actions waiting (with their countdown), scheduled reports ready, npm audit waivers expiring within 14 days, and launch checklist items due within 7 days." />
      {list.length === 0 ? <EmptyState title="Nothing needs you">No alerts, approvals, reports, waivers or checklist items right now.</EmptyState> : GROUPS.map(([k, title]) => {
        const items = list.filter((n) => n.kind === k);
        if (!items.length) return null;
        return (
          <Section key={k} title={title} testId={`notices-${k}`}>
            <ul className="divide-y divide-cc-line">
              {items.map((n) => (
                <li key={n.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                  <div><Link href={n.href} className="text-sm font-medium text-cc-ink hover:underline">{n.title}</Link>{n.detail ? <p className="text-xs text-cc-ink-2">{n.detail}</p> : null}<p className="text-xs text-cc-ink-3">{when(n.at)}</p></div>
                  <Badge tone={n.tone}>{read.has(n.id) ? "read" : n.tone === "bad" ? "urgent" : n.tone === "warn" ? "soon" : "new"}</Badge>
                </li>
              ))}
            </ul>
          </Section>
        );
      })}
    </div>
  );
}
