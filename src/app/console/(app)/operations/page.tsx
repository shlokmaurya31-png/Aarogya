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

/** Command centre §18.1: hospital operations across every hospital, from the rollups (aggregates only, suppressed). */
export default async function Operations({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q), query = queryOf(q);
  const [d, opts, notes, opd, ed, adm, prevOpd] = await Promise.all([
    opsData(range, filters), filterOptions("operations"), annotations(range),
    opsSeries("ops.opd.visits", range, filters), opsSeries("ops.ed.arrivals", range, filters), opsSeries("ops.admissions", range, filters),
    opsSeries("ops.opd.visits", { ...range, from: range.prevFrom, to: range.prevTo }, filters),
  ]);
  const withPrev = opd.map((p, i) => ({ t: p.t, value: p.value, prev: prevOpd[i]?.value ?? null }));
  return (
    <div className="space-y-5">
      <PageHeader title="Hospital operations" intro="OPD, ED, admissions, beds, theatres, lab and radiology turnaround, critical results, pharmacy, medication rounds, pre-auths and no-shows, per hospital (billing totals are on Revenue, for owners and admins). Aggregates only: never a patient, never a bill." actions={<ExportCsv view="operations" query={query} />} />
      <RangeBar path="/console/operations" range={range} filters={filters} filterOptions={opts} />
      <OpsKpis all={d.all} prev={d.prev} />
      <Grid cols={3}>
        <ChartCard title="OPD visits per day" description="Dashed: the previous period" data={withPrev} series={[{ key: "value", label: "This period" }, { key: "prev", label: "Previous period", compare: true }]} annotations={notes} testId="ops-chart-opd" />
        <ChartCard title="ED arrivals per day" kind="bar" data={ed} series={[{ key: "value", label: "Arrivals" }]} annotations={notes} />
        <ChartCard title="Admissions per day" data={adm} series={[{ key: "value", label: "Admissions" }]} annotations={notes} />
      </Grid>
      <OpsTable caption="By hospital" rows={d.rows} hrefFor={(k) => `/console/operations/${k}${query ? `?${query}` : ""}`} testId="ops-table" />
    </div>
  );
}
