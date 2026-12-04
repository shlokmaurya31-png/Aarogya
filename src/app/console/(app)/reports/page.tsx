import Link from "next/link";
import { prisma } from "@/lib/db";
import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { archive, schedules } from "@/lib/platform/reports/service";
import { TEMPLATES } from "@/lib/platform/reports/templates";
import { Badge, EmptyState, PageHeader, Section } from "@/components/console/ds";
import { DataTable } from "@/components/console/ds/DataTable";
import { ConsoleAction } from "@/components/console/ConsoleAction";
import { ReportGenerator, ScheduleForm } from "@/components/console/ReportTools";
import { when } from "@/components/console/ui";

/** Command centre §19: generate internal reports, the archive (every version), compare, and schedules. */
export default async function Reports({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await consoleOrRedirect();
  const q = await searchParams;
  const [list, sched, hospitals, members] = await Promise.all([
    archive(), schedules(), prisma.organization.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true }, take: 500 }),
    prisma.platformMember.findMany({ where: { removedAt: null }, select: { userId: true, user: { select: { displayName: true, email: true } } } }),
  ]);
  const templates = Object.entries(TEMPLATES).map(([id, t]) => ({ id, title: t.title, description: t.description }));
  const orgName = new Map(hospitals.map((h) => [h.id, h.name]));
  const title = (t: string) => TEMPLATES[t as keyof typeof TEMPLATES]?.title ?? t;
  return (
    <div className="space-y-5">
      <PageHeader title="Reports" intro="Internal reports from the same suppressed numbers as the screens: print-ready, with PDF and CSV. Every generation and download is audited. Scheduled reports land here; their email only says one is ready, with a link that needs console sign-in." />
      <Section title="Generate" description={templates.map((t) => `${t.title}: ${t.description}`).join(" · ")}>
        <ReportGenerator templates={templates} hospitals={hospitals} initial={q.generate && q.generate in TEMPLATES ? q.generate : undefined} canGenerate={may(me.role, "SUPPORT")} />
      </Section>
      <Section title="Archive" description="Newest first; versions of the same template and range are numbered. Compare any two of a template." testId="report-archive">
        {list.length ? <DataTable caption="Report archive" columns={[{ key: "t", label: "Report" }, { key: "r", label: "Range" }, { key: "v", label: "Version", numeric: true }, { key: "h", label: "Hospital" }, { key: "w", label: "Generated" }, { key: "s", label: "How" }]}
          rows={list.map((r) => ({ id: r.id, href: `/console/reports/${r.id}`, cells: { t: title(r.template), r: `${r.rangeFrom.toISOString().slice(0, 10)} to ${r.rangeTo.toISOString().slice(0, 10)}`, v: r.version, h: orgName.get((r.filters as Record<string, string>).organizationId ?? "") ?? "all", w: when(r.createdAt), s: r.scheduleId ? "scheduled" : "by hand" } }))} />
          : <EmptyState title="No reports yet">Generate one above, or schedule one below.</EmptyState>}
      </Section>
      <Section title="Schedules" description="The hourly job generates each due report into the archive and emails the people chosen that it's ready (a sign-in link; never the report).">
        {sched.length ? <ul className="mb-4 divide-y divide-cc-line text-sm">{sched.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{title(s.template)} <Badge>{s.cadence.toLowerCase()}</Badge> <span className="text-xs text-cc-ink-3">next {when(s.nextRunAt)}{s.lastRunAt ? ` · last ${when(s.lastRunAt)}` : ""} · {s.recipientUserIds.length} recipient{s.recipientUserIds.length === 1 ? "" : "s"}</span></span>
            {may(me.role, "CHANGE") ? <ConsoleAction op="report.schedule.delete" label="Stop" fixed={{ id: s.id }} /> : null}
          </li>))}</ul> : null}
        {may(me.role, "CHANGE") ? <ScheduleForm templates={templates} hospitals={hospitals} members={members.map((m) => ({ userId: m.userId, label: m.user.displayName || m.user.email }))} /> : <p className="text-sm text-cc-ink-2">Owners and admins set schedules.</p>}
      </Section>
      <p className="text-xs text-cc-ink-3"><Link href="/console/reports/compare" className="underline">Compare two reports</Link></p>
    </div>
  );
}
