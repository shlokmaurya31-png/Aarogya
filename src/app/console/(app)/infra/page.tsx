import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { prisma } from "@/lib/db";
import { Card, Page, Table, when } from "@/components/console/ui";
import { MetricChart } from "@/components/console/MetricChart";
import { ConsoleAction } from "@/components/console/ConsoleAction";

/** Console 2 (§14 i): cost by component against budget, the starting forecast, database growth, the outbox and the last restore drill. */
export default async function Infra() {
  const me = await consoleOrRedirect();
  const [costs, dbHours, backlog] = await Promise.all([
    prisma.costEntry.findMany({ orderBy: [{ month: "desc" }, { component: "asc" }], take: 120 }),
    prisma.platformMetricHourly.findMany({ where: { metric: "db.bytes" }, orderBy: { hour: "asc" }, take: 24 * 90, select: { hour: true, value: true } }),
    prisma.platformMetricHourly.findMany({ where: { metric: "outbox.backlog" }, orderBy: { hour: "asc" }, take: 24 * 14, select: { hour: true, value: true, dims: true } }),
  ]);
  const months = [...new Set(costs.map((c) => c.month.toISOString().slice(0, 7)))];
  const cell = (m: string, comp: string, kind: string) => { const c = costs.find((x) => x.month.toISOString().slice(0, 7) === m && x.component === comp && x.kind === kind); return c ? `$${Number(c.amountUsd).toFixed(2)}` : "—"; };
  const drills = path.join(process.cwd(), ".verify-report", "dr");
  const lastDrill = existsSync(drills) ? readdirSync(drills).filter((f) => /^drill-.*\.md$/.test(f)).sort().pop() : undefined;
  const drill = lastDrill ? readFileSync(path.join(drills, lastDrill), "utf8").split("\n").filter((l) => /^- (Date|Result|Dump)/.test(l)) : [];
  const bench = path.join(process.cwd(), "docs", "COST_BENCHMARK.md");
  const forecast = existsSync(bench) ? readFileSync(bench, "utf8").split("\n").filter((l) => /^\| (\*\*Total|Per hospital)/.test(l)) : [];
  return (
    <Page title="Infrastructure and cost" intro="Monthly cost by component against budget (owners enter or import it; AI cost comes from the rollups), the forecast, database growth, the outbox and the last restore drill.">
      <Card title="Monthly cost (actual / budget)">
        <Table caption="Monthly cost" columns={["Month", ...["VERCEL", "SUPABASE", "STORAGE", "AI", "EMAIL", "SMS", "OTHER"].map((c) => c.toLowerCase())]} rows={months.map((m) => [m, ...["VERCEL", "SUPABASE", "STORAGE", "AI", "EMAIL", "SMS", "OTHER"].map((c) => `${cell(m, c, "ACTUAL")} / ${cell(m, c, "BUDGET")}`)])} empty="No costs entered yet." />
        {may(me.role, "CHANGE") ? <ConsoleAction op="cost.enter" label="Enter a cost" fields={[{ name: "month", label: "Month (YYYY-MM-01)" }, { name: "component", label: "Component", type: "select", options: ["VERCEL", "SUPABASE", "STORAGE", "AI", "EMAIL", "SMS", "OTHER"] }, { name: "kind", label: "Kind", type: "select", options: ["ACTUAL", "BUDGET", "FORECAST"] }, { name: "amountUsd", label: "Amount (USD)" }, { name: "note", label: "Note", required: false }]} /> : null}
      </Card>
      <Card title="Starting forecast (docs/COST_BENCHMARK.md, pending owner confirmation)"><pre className="overflow-x-auto text-xs">{forecast.join("\n") || "—"}</pre></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <MetricChart title="Database size (MB, hourly)" points={dbHours.map((h) => ({ t: h.hour.toISOString().slice(0, 13), value: Math.round(Number(h.value) / 1_048_576) }))} />
        <MetricChart title="Outbox backlog (events, hourly)" points={backlog.map((h) => ({ t: `${h.hour.toISOString().slice(0, 13)} ${(h.dims as Record<string, string>).lane}`, value: Number(h.value) }))} kind="bar" />
      </div>
      <Card title="Last restore drill (npm run dr:drill)"><ul className="text-sm">{drill.length ? drill.map((l) => <li key={l}>{l.replace(/^- /, "")}</li>) : <li>No drill report on this server.</li>}</ul></Card>
      <p className="text-xs text-slate-600 dark:text-slate-300">p95 latency, error trends and deploy history come from Vercel; until they&apos;re imported, see Vercel&apos;s dashboard. As of {when(new Date())}.</p>
    </Page>
  );
}
