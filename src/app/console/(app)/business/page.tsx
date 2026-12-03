import Link from "next/link";
import { consoleOrRedirect } from "@/lib/platform/page";
import { parseRange } from "@/lib/platform/metrics/query";
import { costAgainstBudget, pipeline, unitEconomics } from "@/lib/platform/business";
import { Grid, KpiRow, KpiTile, PageHeader, Section, EmptyState } from "@/components/console/ds";
import { ChartCard } from "@/components/console/ds/ChartCard";
import { DataTable } from "@/components/console/ds/DataTable";

/** Command centre §18.8: unit economics per hospital, the month's cost against budget and forecast, pipeline value and
 *  stage conversion, and cohorts (Growth). Company numbers; per-hospital AI cost suppressed with its request count. */
const money = (n: number | string | null) => (typeof n === "number" ? `$${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : n);
const inr = (minor: number) => `₹${Math.round(minor / 100).toLocaleString("en-IN")}`;
export default async function Business({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const range = parseRange(await searchParams);
  const [cost, units, pipe] = await Promise.all([costAgainstBudget(range.to), unitEconomics(range.to), pipeline()]);
  return (
    <div className="space-y-5">
      <PageHeader title="Business and finance" intro={`Unit economics per hospital, ${cost.month}'s cost against budget with a forecast, the pipeline's value and conversion. Cohorts and retention are on Growth.`} actions={<Link href="/console/growth" className="text-sm text-cc-accent underline">Cohorts and retention</Link>} />
      <KpiRow label="Business key figures">
        <KpiTile label={`Cost ${cost.month} to date`} value={money(cost.actual)} testId="biz-cost" />
        <KpiTile label="Budget" value={cost.budget ? money(cost.budget) : "not set"} />
        <KpiTile label="Forecast for the month" value={money(cost.forecast)} hint={cost.overBudget ? "over budget" : cost.budget ? "within budget" : undefined} goodWhen="down" />
        <KpiTile label="Open pipeline value / month" value={inr(pipe.openValueMinor)} />
        <KpiTile label="Live value / month" value={inr(pipe.liveValueMinor)} />
        <KpiTile label="Hospitals costed" value={units.rows.length} />
      </KpiRow>
      <Grid>
        <ChartCard title={`Cost by component, ${cost.month}`} kind="bar" data={cost.lines.map((l) => ({ t: l.component, actual: Math.round(l.actual * 1_000_000), budget: Math.round(l.budget * 1_000_000), forecast: Math.round(l.forecast * 1_000_000) }))} unit="usd"
          series={[{ key: "actual", label: "Actual" }, { key: "forecast", label: "Forecast" }, { key: "budget", label: "Budget", compare: true }]} />
        <ChartCard title="Pipeline by stage (leads)" kind="bar" data={pipe.byStage.map((s) => ({ t: s.stage.toLowerCase().replace(/_/g, " "), leads: s.leads }))} series={[{ key: "leads", label: "Leads" }]} />
      </Grid>
      <Section title={`Cost to serve per hospital, ${units.month}`} description={`Infrastructure ($${units.infraUsd}) shared by each hospital's share of activity, plus its own AI cost. Enter costs on Infrastructure and cost.`} testId="unit-economics">
        {units.rows.length ? <DataTable caption="Cost to serve" columns={[{ key: "n", label: "Hospital" }, { key: "s", label: "Activity share %", numeric: true }, { key: "i", label: "Infrastructure", numeric: true }, { key: "a", label: "AI", numeric: true }, { key: "t", label: "Cost to serve", numeric: true }]}
          rows={units.rows.map((r) => ({ id: r.organizationId, href: `/console/operations/${r.organizationId}`, cells: { n: r.name, s: r.activitySharePct, i: money(r.infraUsd), a: money(r.aiUsd), t: money(r.costToServeUsd) } }))} />
          : <EmptyState title="No activity this month yet">Cost to serve appears once hospitals have activity and costs are entered.</EmptyState>}
      </Section>
      <Grid>
        <Section title="Stage conversion" description="Leads that reached the next stage, of those that reached this one">
          <DataTable caption="Stage conversion" columns={[{ key: "f", label: "From" }, { key: "t", label: "To" }, { key: "r", label: "Reached", numeric: true }, { key: "c", label: "Converted", numeric: true }, { key: "p", label: "%", numeric: true }]} rows={pipe.conversion.map((c) => ({ id: c.from, cells: { f: c.from.toLowerCase(), t: c.to.toLowerCase(), r: c.reached, c: c.converted, p: c.pct } }))} />
        </Section>
        <Section title="Pipeline value by stage" description="Expected monthly contract value, where entered on the lead">
          <DataTable caption="Pipeline value" columns={[{ key: "s", label: "Stage" }, { key: "l", label: "Leads", numeric: true }, { key: "v", label: "Value / month", numeric: true }]} rows={pipe.byStage.map((s) => ({ id: s.stage, cells: { s: s.stage.toLowerCase().replace(/_/g, " "), l: s.leads, v: inr(s.valueMinor) } }))} />
        </Section>
      </Grid>
    </div>
  );
}
