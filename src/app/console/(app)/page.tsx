import Link from "next/link";
import { consoleOrRedirect } from "@/lib/platform/page";
import { Card, Page, Table, when } from "@/components/console/ui";
import { Kpi, KpiGrid, RangeBar } from "@/components/console/metrics";
import { MetricChart } from "@/components/console/MetricChart";
import { ExportCsv } from "@/components/console/ExportCsv";
import { pendingActions, health } from "@/lib/platform/views";
import { parseFilters, parseRange } from "@/lib/platform/metrics/query";
import { filterOptions } from "@/lib/platform/metrics/filters";
import { overviewData } from "@/lib/platform/metrics/screens";
import { failedSignInSummary } from "@/lib/auth/failedSignIns";
import { demoAccounts } from "@/lib/platform/demoGuard";
import { prisma } from "@/lib/db";

/** Console 2 (§14 a): the KPI tiles (rollups only, suppressed), each opening its detail page, and the alerts strip. */
export default async function Overview({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await consoleOrRedirect();
  const q = await searchParams;
  const range = parseRange(q), filters = parseFilters(q);
  const query = new URLSearchParams(Object.entries(q).filter(([, v]) => typeof v === "string") as [string, string][]).toString();
  const [d, pending, h, signIns, demo] = await Promise.all([overviewData(range, filters), pendingActions(), health(), failedSignInSummary(), demoAccounts(prisma)]);
  const t = d.tiles;
  const alerts = [
    ...signIns.alerts.map((a) => `Failed sign-ins: ${a.kind === "ACCOUNT" ? "account" : "address"} ${a.who}, ${a.count} in ${signIns.thresholds.windowMinutes} minutes`),
    ...(h.deadLettered.length ? [`${h.deadLettered.length} dead-lettered event(s)`] : []),
    ...(h.oldestWaitingSeconds > 900 ? [`Outbox: the oldest event has waited ${Math.round(h.oldestWaitingSeconds / 60)} minutes`] : []),
    ...(demo.count ? [`${demo.count} demo account(s) present`] : []),
    ...(t.openIncidents ? [`${t.openIncidents} incident(s) open`] : []),
    ...(pending.length ? [`${pending.length} dangerous action(s) waiting for approval`] : []),
  ];
  const link = (p: string) => `${p}${query ? `?${query}` : ""}`;
  return (
    <Page title="Overview" intro="The company at a glance, from the rollups (patients and doctors as suppressed aggregates only). Every number opens its detail page.">
      <RangeBar path="/console" range={range} filters={filters} filterOptions={await filterOptions("overview")} />
      <section aria-label="Alerts" data-testid="alerts-strip" className={`rounded-lg border p-3 text-sm ${alerts.length ? "border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100" : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"}`}>
        {alerts.length ? <ul className="list-disc pl-5">{alerts.map((a) => <li key={a}>{a}</li>)}</ul> : <p>No alerts.</p>}
      </section>
      <KpiGrid>
        <Kpi testId="kpi-organisations" label="Organisations" value={t.organisations} href="/console/hospitals" />
        <Kpi testId="kpi-hospitals-live" label="Hospitals live" value={t.hospitalsLive} href="/console/pipeline" />
        <Kpi label="Hospitals in pilot" value={t.hospitalsPilot} href="/console/pipeline" />
        <Kpi label="Hospitals onboarding" value={t.hospitalsOnboarding} href="/console/pipeline" />
        <Kpi testId="kpi-doctors" label="Active doctors" value={t.doctors.value} prev={t.doctors.prev} change={t.doctors.change} href={link("/console/doctors")} />
        <Kpi testId="kpi-accounts" label="Patient accounts" value={t.accounts.value} prev={t.accounts.prev} change={t.accounts.change} href={link("/console/growth")} />
        <Kpi label="Weekly active patients" value={t.wau.value} prev={t.wau.prev} change={t.wau.change} href={link("/console/growth")} />
        <Kpi label="Records uploaded" value={t.uploads.value} prev={t.uploads.prev} change={t.uploads.change} href={link("/console/records")} />
        <Kpi testId="kpi-ai" label="AI questions" value={t.aiQuestions.value} prev={t.aiQuestions.prev} change={t.aiQuestions.change} href={link("/console/ai")} />
        <Kpi label="AI cost" value={t.aiCostMicroUsd} unit="usd" href={link("/console/ai")} />
        <Kpi label="Event error rate" value={`${t.errorRate}%` as never} href="/console/health" />
        <Kpi label="Open incidents" value={t.openIncidents} href="/console/incidents" />
        <Kpi testId="kpi-launch" label="Launch blockers" value={t.launchBlockers} href="/console/launch" />
      </KpiGrid>
      <div className="grid gap-4 lg:grid-cols-3">
        <MetricChart title="Sign-ups per day" points={d.trends.accounts} />
        <MetricChart title="Records uploaded per day" points={d.trends.uploads} kind="bar" />
        <MetricChart title="AI questions per day" points={d.trends.ai} />
      </div>
      <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300"><span>As of {when(d.asOf)}</span><ExportCsv view="overview" query={query} /></div>
      <Card title="Waiting for approval"><Table caption="Pending dangerous actions" columns={["Action", "Requested", "Runs automatically"]} rows={pending.map((p) => [p.kind, when(p.requestedAt), p.executeAfter ? when(p.executeAfter) : "on approval"])} empty="Nothing waiting." /></Card>
      <p className="text-xs"><Link href="/console/approvals" className="underline">All approvals</Link></p>
    </Page>
  );
}
