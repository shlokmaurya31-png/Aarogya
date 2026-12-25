import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/db";
import { consoleOrRedirect } from "@/lib/platform/page";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { opsData, opsSeries } from "@/lib/platform/metrics/screensCc";
import { annotations } from "@/lib/platform/annotations";
import { PageHeader, Grid } from "@/components/console/ds";
import { ChartCard } from "@/components/console/ds/ChartCard";
import { RangeBar } from "@/components/console/metrics";
import { ExportCsv } from "@/components/console/ExportCsv";
import { OpsKpis, OpsTable } from "@/components/console/OpsView";
import { queryOf } from "@/components/console/screen";

/** Command centre §18.1: one hospital's operations, per facility (the drill-down from the operations table and tiles). */
export default async function HospitalOperations({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const org = await prisma.organization.findUnique({ where: { id }, select: { id: true, name: true } });
  if (!org) notFound();
  const range = parseRange(q), filters = { ...parseFilters(q), organizationId: org.id };
  const query = queryOf({ ...q, organizationId: org.id });
  const [d, opts, notes, opd, ed, labTat] = await Promise.all([
    opsData(range, filters, "facilityId"), filterOptions("operationsHospital", { organizationId: org.id }), annotations(range),
    opsSeries("ops.opd.visits", range, filters), opsSeries("ops.ed.arrivals", range, filters), opsSeries("ops.lab.tat", range, filters),
  ]);
  return (
    <div className="space-y-5">
      <PageHeader title={`${org.name}: operations`} intro="This hospital's operations by facility. Aggregates only." actions={<><Link href={`/console/hospitals/${org.id}`} className="text-sm text-cc-accent underline">Hospital page</Link><ExportCsv view="operations" query={query} /></>} />
      <RangeBar path={`/console/operations/${org.id}`} range={range} filters={filters} filterOptions={opts} />
      <OpsKpis all={d.all} prev={d.prev} />
      <Grid cols={3}>
        <ChartCard title="OPD visits per day" data={opd} series={[{ key: "value", label: "OPD visits" }]} annotations={notes} />
        <ChartCard title="ED arrivals per day" kind="bar" data={ed} series={[{ key: "value", label: "ED arrivals" }]} annotations={notes} />
        <ChartCard title="Lab results per day" data={labTat} series={[{ key: "value", label: "Results" }]} annotations={notes} />
      </Grid>
      <OpsTable caption="By facility" rows={d.rows} testId="ops-facility-table" />
    </div>
  );
}
