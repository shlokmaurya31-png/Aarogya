import { consoleOrRedirect } from "@/lib/platform/page";
import { Card } from "@/components/console/ui";
import { Breakdown, Kpi, KpiGrid } from "@/components/console/metrics";
import { MetricChart } from "@/components/console/MetricChart";
import { MetricsScreen, grid2, queryOf } from "@/components/console/screen";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { growthData } from "@/lib/platform/metrics/screens";
import { AI_LANGUAGES } from "@/lib/ai/languages";

/** Console 2 (§14 d): growth and patients, aggregates only, every breakdown suppressed. */
export default async function Growth({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q);
  const d = await growthData(range, filters);
  return (
    <MetricsScreen title="Growth and patients" intro="Aggregates only: no person appears here. Any count under 5 shows as <5, and a total that would reveal one is suppressed too." path="/console/growth" view="growth" range={range} filters={filters} query={queryOf(q)}
      filterOptions={{ language: AI_LANGUAGES.map((l) => ({ value: l, label: l })) }}>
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
      </div>
    </MetricsScreen>
  );
}
