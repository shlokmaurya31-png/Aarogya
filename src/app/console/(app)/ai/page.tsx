import { consoleOrRedirect } from "@/lib/platform/page";
import { Card, Table, when } from "@/components/console/ui";
import { aiView } from "@/lib/platform/views";

import { Breakdown, Kpi, KpiGrid } from "@/components/console/metrics";
import { MetricChart } from "@/components/console/MetricChart";
import { MetricsScreen, grid2, queryOf } from "@/components/console/screen";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { aiData } from "@/lib/platform/metrics/screens";
import { prisma } from "@/lib/db";
import { breakdown } from "@/lib/platform/metrics/query";

/** Console 2 (§14 g): usage and cost from the rollups (suppressed), the evaluation history, and the AI switches. */
export default async function Ai({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q);
  const [a, d, languages, facilitiesOff, ingest] = await Promise.all([aiView(), aiData(range, filters),
    prisma.aiLanguageSwitch.findMany({ orderBy: { language: "asc" }, select: { language: true, enabled: true, evaluationId: true, changedAt: true } }),
    prisma.facilityAiSwitch.findMany({ where: { enabled: false }, select: { facilityId: true, changedAt: true, changedVia: true } }),
    breakdown("knowledge.ingest", "status", range, filters)]);
  // Command centre §18.6: abstention (no record) and refusal rates, from the same suppressed outcome breakdown: a rate
  // only where both counts behind it are 5 or more.
  const total = d.byOutcome.cells.reduce((x, c) => x + (typeof c.value === "number" ? c.value : 0), 0);
  const rate = (k: string) => { const v = d.byOutcome.cells.find((c) => c.key === k)?.value; return typeof v === "number" && v >= 5 && total >= 5 ? Math.round((v / total) * 1000) / 10 : v === undefined || v === 0 ? 0 : "<5"; };
  const evalPoints = a.evaluations.map((e) => ({ t: `p${String(e.phase)} ${String(e.ranAt ?? "").slice(0, 10)}`, value: Math.round(Number(e.recall8 ?? 0) * 1000) }));
  return (
    <MetricsScreen title="AI and quality" intro="Usage and cost from the rollups (counts under 5 shown as <5), abstentions and refusals, the full evaluation history, and the per-language and per-facility switches." path="/console/ai" view="ai" range={range} filters={filters} query={queryOf(q)} filterOptions={await filterOptions("ai")}>
      <KpiGrid><Kpi label="AI questions" value={d.cost.value} prev={d.cost.prev} change={d.cost.change} /><Kpi label="Cost" value={d.cost.sum} unit="usd" />
        <Kpi testId="ai-abstention" label="Abstention rate (no record), %" value={rate("NO_RECORD") as never} /><Kpi label="Safety refusals, %" value={rate("REFUSED_SAFETY") as never} /><Kpi label="Language unavailable, %" value={rate("LANGUAGE_UNAVAILABLE") as never} /></KpiGrid>
      <div className={grid2}>
        <MetricChart title="AI questions per day" points={d.requests} />
        <Card title="By outcome (abstention = no record; refusals)"><Breakdown caption="AI by outcome" dim="Outcome" data={d.byOutcome} /></Card>
        <Card title="By mode"><Breakdown caption="AI by mode" dim="Mode" data={d.byMode} unit="usd" /></Card>
        <Card title="By model"><Breakdown caption="AI by model" dim="Model" data={d.byModel} unit="usd" /></Card>
        <Card title="By organisation"><Breakdown caption="AI by organisation" dim="Organisation" data={d.byOrganization} unit="usd" link={(k) => (k === "none" || k === "<5" ? null : `/console/hospitals/${k}`)} /></Card>
        <MetricChart title="Held-out Recall@8 by run (×1000)" points={evalPoints} kind="bar" />
      </div>
      <Card title="Facility budget use (the range's last day)"><Table caption="Facility budget use" columns={["Facility", "Tokens used", "Daily budget", "Share"]} rows={d.budgets.map((b) => [b.facility, typeof b.used === "number" ? b.used.toLocaleString("en-IN") : b.used, b.budget.toLocaleString("en-IN"), b.share])} empty="No AI use on that day." /></Card>
      <Card title="People's daily AI budgets (how far each got; counts under 5 shown as <5)"><Breakdown caption="Person budget use" dim="Share of budget" data={d.personBudget} /></Card>
      <Card title="Provider health">
        {d.health.pending ? <p className="mb-2 text-sm font-semibold" data-testid="provider-pending">{d.health.pending}</p> : null}
        <Table caption="Provider health" columns={["Provider", "Requests (model)", "Error rate", "Average latency", "Last successful call"]} rows={d.health.providers.map((p) => [p.provider, p.requests, p.errorRate, p.avgLatencyMs === null ? "—" : `${p.avgLatencyMs} ms`, p.lastOk ? when(p.lastOk) : "—"])} empty="No model calls in this range." />
      </Card>
      <Card title="Per-language AI switches"><Table caption="Language switches" columns={["Language", "On", "Evaluation", "Changed"]} rows={languages.map((l) => [l.language, l.enabled ? "yes" : "no", l.evaluationId ?? "—", when(l.changedAt)])} empty="Only English is on (no language switched yet)." /></Card>
      <Card title="Facilities with AI turned off"><Table caption="Facility AI switches" columns={["Facility", "Since", "By"]} rows={facilitiesOff.map((f) => [f.facilityId, when(f.changedAt), f.changedVia.toLowerCase().replace("_", " ")])} empty="None: AI is on everywhere it's allowed." /></Card>
      <Card title="Evaluation history (held-out runs)"><Table caption="Evaluations" columns={["Phase", "Split", "Commit", "Recall@8", "MRR", "Confidently wrong"]} rows={a.evaluations.map((e) => [String(e.phase), String(e.split ?? "default"), String(e.commit), String(e.recall8), String(e.mrr), String(e.confidentlyWrong ?? "—")])} /></Card>
      <Card title="Real-provider runs (npm run phase8:real)"><Table caption="Real-provider runs" columns={["When", "Result", "Steps"]} rows={a.realRuns.map((r) => [String(r.at), String(r.overall), ((r.steps as { step: number; status: string }[] | undefined) ?? []).map((x) => `${x.step}: ${x.status.toLowerCase()}`).join(", ")])} empty="None yet: they need provider keys (docs/PHASE8_REAL_PROVIDER_PLAN.md)." /></Card>
      <Card title="Knowledge pipeline health (document versions by ingestion status)"><Breakdown caption="Knowledge ingestion status" dim="Status" data={ingest} /></Card>
      <Card title="Knowledge ingestion failures"><Table caption="Ingestion failures" columns={["Version", "Organisation", "Attempts", "When"]} rows={a.knowledgeFailures.map((f) => [f.versionId, f.organizationId, f.attempts, when(f.at)])} empty="None." /></Card>
    </MetricsScreen>
  );
}
