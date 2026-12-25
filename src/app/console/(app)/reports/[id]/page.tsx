import { notFound } from "next/navigation";
import Link from "next/link";
import { consoleOrRedirect } from "@/lib/platform/page";
import { getReport } from "@/lib/platform/reports/service";
import { prisma } from "@/lib/db";
import { ReportView } from "@/components/console/ReportView";
import { PrintButton } from "@/components/console/ReportTools";
import { btn } from "@/components/console/ds";

/** Command centre §19: one stored report: print-ready, PDF and CSV (each download audited), and compare with the
 *  previous version or the previous report of the same template. The link in a scheduled report's email lands here
 *  (console sign-in first). */
export default async function Report({ params }: { params: Promise<{ id: string }> }) {
  await consoleOrRedirect();
  const { id } = await params;
  const r = await getReport(id);
  if (!r) notFound();
  const prev = await prisma.platformReport.findFirst({ where: { template: r.template, createdAt: { lt: r.createdAt }, id: { not: r.id } }, orderBy: { createdAt: "desc" }, select: { id: true } });
  return (
    <div className="space-y-4">
      <div className="cc-noprint flex flex-wrap items-center gap-2">
        <Link href="/console/reports" className={btn.ghost}>← Archive</Link>
        <span className="ml-auto" />
        <PrintButton />
        <a href={`/api/console/reports/${r.id}/pdf`} className={btn.secondary} data-testid="report-pdf" download>Download PDF</a>
        <a href={`/api/console/reports/${r.id}/csv`} className={btn.secondary} data-testid="report-csv" download>Download CSV</a>
        {prev ? <Link href={`/console/reports/compare?a=${prev.id}&b=${r.id}`} className={btn.secondary}>Compare with the previous</Link> : null}
      </div>
      <ReportView d={r.data} meta={{ template: r.template, version: r.version, generatedAt: r.createdAt.toISOString(), scheduled: !!r.scheduleId }} />
    </div>
  );
}
