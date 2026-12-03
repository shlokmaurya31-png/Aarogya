import { consoleOrRedirect } from "@/lib/platform/page";
import { Card } from "@/components/console/ui";
import { Breakdown, Kpi, KpiGrid } from "@/components/console/metrics";
import { MetricChart } from "@/components/console/MetricChart";
import { MetricsScreen, grid2, queryOf } from "@/components/console/screen";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { growthData } from "@/lib/platform/metrics/screens";

/** Console 2 (§14 d): growth and patients, aggregates only, every breakdown suppressed. */
export default async function Growth({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q);
  const d = await growthData(range, filters);
  return (
    <MetricsScreen title="Growth and patients" intro="Aggregates only: no person appears here. Any count under 5 shows as <5, and a total that would reveal one is suppressed too." path="/console/growth" view="growth" range={range} filters={filters} query={queryOf(q)}
      filterOptions={await filterOptions("growth")}>
      <KpiGrid>
        <Kpi label="Daily active (last day)" value={d.dau.value} prev={d.dau.prev} change={d.dau.change} />
        <Kpi label="Weekly active" value={d.wau.value} prev={d.wau.prev} change={d.wau.change} />
        <Kpi label="Monthly active" value={d.mau.value} prev={d.mau.prev} change={d.mau.change} />
      </KpiGrid>
      <div className={grid2}>
        <Card title="Funnel (of the period's sign-ups)"><Breakdown caption="Funnel" dim="Step" data={d.funnel} /></Card>
        <MetricChart title="Sign-ups per day" points={d.signups} />
        <Card title="By state (India)"><Breakdown caption="Patients by state" dim="State" data={d.byState} /></Card>
        <Card title="App language"><Breakdown caption="App language" dim="Language" data={d.language} /></Card>
        <Card title="Age band"><Breakdown caption="Age band" dim="Age" data={d.ageBand} /></Card>
        <Card title="Households: members by type"><Breakdown caption="Household members" dim="Member type" data={d.households} /></Card>
        <Card title="Devices"><Breakdown caption="Devices" dim="Device" data={d.device} /></Card>
        <Card title="Operating systems"><Breakdown caption="Operating systems" dim="OS" data={d.os} /></Card>
        <Card title={`Hospital staff active, week of ${d.staffWeekly.week ?? "—"}`}><Breakdown caption="Staff weekly active by hospital" dim="Hospital" data={d.staffWeekly.data} link={(k) => (k === "<5" ? null : `/console/hospitals/${k}`)} /></Card>
      </div>
      <Card title="Weekly sign-up cohorts: retention (active = any patient action; counts under 5 shown as <5)">
        <div className="overflow-x-auto" data-testid="cohort-table" tabIndex={0} role="region" aria-label="Weekly sign-up cohorts">
          <table className="min-w-full text-left text-xs">
            <caption className="sr-only">Weekly cohorts and retention</caption>
            <thead><tr><th scope="col" className="px-2 py-1">Sign-up week</th><th scope="col" className="px-2 py-1">Size</th>{Array.from({ length: 12 }, (_, i) => <th key={i} scope="col" className="px-2 py-1">W{i + 1}</th>)}</tr></thead>
            <tbody>{d.cohorts.length ? d.cohorts.map((c) => (
              <tr key={c.cohortWeek}><th scope="row" className="px-2 py-1 font-normal">{c.cohortWeek}</th><td className="px-2 py-1 tabular-nums">{String(c.size)}</td>
                {c.cells.map((x, i) => <td key={i} className="px-2 py-1 tabular-nums" data-suppressed={x.count === "<5" ? "true" : undefined}>{x.count === null ? "" : `${x.pct} (${String(x.count)})`}</td>)}</tr>
            )) : <tr><td colSpan={14} className="px-2 py-2">No cohorts in this range.</td></tr>}</tbody>
          </table>
        </div>
      </Card>
    </MetricsScreen>
  );
}
