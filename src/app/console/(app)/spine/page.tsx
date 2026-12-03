import Link from "next/link";
import { consoleOrRedirect } from "@/lib/platform/page";
import { may } from "@/lib/platform/access";
import { parseRange } from "@/lib/platform/metrics/query";
import { EVENT_STATUSES, consumerThroughput, eventList, spineOverview } from "@/lib/platform/spine";
import { recentJobs, renderedAt } from "@/lib/platform/jobRuns";
import { Badge, EmptyState, Grid, KpiRow, KpiTile, PageHeader, Section, input, btn } from "@/components/console/ds";
import { ChartCard } from "@/components/console/ds/ChartCard";
import { DataTable } from "@/components/console/ds/DataTable";
import { RangeBar } from "@/components/console/metrics";
import { ConsoleAction } from "@/components/console/ConsoleAction";
import { LiveRefresh } from "@/components/console/shell/LiveRefresh";
import { when } from "@/components/console/ui";

/** Command centre §18.3: the workflow spine: events by type and status, consumers, dead letters (with retry), lanes,
 *  and the cron and worker runs. Event ids and aggregate ids only: never a payload, an error message or a person. */
const tone = (s: string) => (s === "DEAD_LETTER" ? "bad" : s === "RETRY" || s === "PENDING" ? "warn" : s === "PROCESSED" ? "good" : "info");
export default async function Spine({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await consoleOrRedirect();
  const q = await searchParams;
  const s = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  const range = parseRange(q);
  const [ov, list, dead, tp, jobs] = await Promise.all([
    spineOverview(range), eventList({ status: s("status"), type: s("type"), aggregateId: s("aggregateId") }), eventList({ status: "DEAD_LETTER", take: 25 }),
    consumerThroughput(), recentJobs(168),
  ]);
  const live = ov.lanes.find((l) => l.lane === "live")!, bulk = ov.lanes.find((l) => l.lane === "bulk")!;
  return (
    <div className="space-y-5">
      <PageHeader title="Event explorer" intro="The workflow spine: event types, counts, lag and failures per type and consumer; dead letters with retry; outbox lanes; the cron and worker runs. It shows event ids and aggregate ids only, never what an event carries." actions={<LiveRefresh renderedAt={renderedAt()} />} />
      <RangeBar path="/console/spine" range={range} filters={{}} />
      <KpiRow label="Spine key figures">
        <KpiTile label="Dead letters" value={ov.dead} goodWhen="down" testId="spine-dead" href="/console/spine?status=DEAD_LETTER" />
        <KpiTile label="Live lane waiting" value={live.waiting} goodWhen="down" hint={`oldest ${Math.round(live.oldestSeconds / 60)} min`} />
        <KpiTile label="Bulk lane waiting" value={bulk.waiting} goodWhen="down" hint={`oldest ${Math.round(bulk.oldestSeconds / 60)} min`} />
        <KpiTile label="Ticks (7 days)" value={jobs.runs.length} hint={`${jobs.failed} failed · p95 ${jobs.p95Ms} ms`} />
        <KpiTile label="Last good tick" value={jobs.lastOk ? when(jobs.lastOk) : "none"} />
        <KpiTile label="Consumers active" value={tp.consumers.length} />
      </KpiRow>
      <Grid>
        <ChartCard title="Events per day" description="Dead letters as the second series" data={ov.perDay.map((p, i) => ({ t: p.t, value: p.value, dead: ov.deadPerDay[i]?.value ?? 0 }))} series={[{ key: "value", label: "Events" }, { key: "dead", label: "Dead-lettered" }]} />
        <ChartCard title="Deliveries processed per hour (48 h)" kind="bar" data={tp.perHour} series={[{ key: "value", label: "Processed" }]} />
      </Grid>
      <Section title="Dead letters" description="Fix the consumer first (RUNBOOK §8), then retry: the event goes back to the queue with its attempts reset. Owner, admin or support; a reason; audited." testId="dead-letters">
        {dead.length ? (
          <ul className="divide-y divide-cc-line">
            {dead.map((e) => (
              <li key={e.eventId} className="flex flex-wrap items-start justify-between gap-3 py-3" data-testid="dead-letter-row">
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-cc-ink">{e.eventType} <span className="text-cc-ink-3">v{e.eventVersion}</span> <Badge tone="bad">dead letter</Badge></p>
                  <p className="break-all text-xs text-cc-ink-2">event <code>{e.eventId}</code> · {e.aggregateType} <code>{e.aggregateId}</code> · {e.attemptCount} attempts · {e.lastErrorCode ?? "no code"} · {when(e.recordedAt)}</p>
                  <p className="text-xs text-cc-ink-3">Consumers: {e.deliveries.map((d) => `${d.consumerName} ${d.status.toLowerCase()}${d.lastErrorCode ? ` (${d.lastErrorCode})` : ""}`).join(" · ") || "none"}</p>
                </div>
                {may(me.role, "SUPPORT") ? <ConsoleAction op="spine.retry" label="Retry" fixed={{ eventId: e.eventId }} fields={[{ name: "reason", label: "Reason (the fix)" }]} /> : null}
              </li>
            ))}
          </ul>
        ) : <EmptyState title="No dead letters">Every event was delivered, or is still being retried.</EmptyState>}
      </Section>
      <Grid>
        <Section title="Event types" description="Recorded in the range, from the rollup"><DataTable caption="Event types" columns={[{ key: "type", label: "Type" }, { key: "n", label: "Events", numeric: true }]} rows={ov.byType.map((t) => ({ id: t.key, href: `/console/spine?type=${encodeURIComponent(t.key)}`, cells: { type: t.key, n: t.value } }))} pageSize={10} /></Section>
        <Section title="Consumers" description="Deliveries in the range; failures; throughput per hour over 48 h"><DataTable caption="Consumers" columns={[{ key: "c", label: "Consumer" }, { key: "n", label: "Deliveries", numeric: true }, { key: "f", label: "Failed", numeric: true }, { key: "h", label: "Per hour", numeric: true }]}
          rows={ov.byConsumer.map((c) => ({ id: c.key, cells: { c: c.key, n: c.value, f: ov.failedByConsumer.find((x) => x.key === c.key)?.value ?? 0, h: tp.consumers.find((x) => x.consumer === c.key)?.perHour ?? 0 } }))} pageSize={10} /></Section>
      </Grid>
      <Section title="Events" description="The newest 50 matching the filter (live)" testId="event-list">
        <form method="get" action="/console/spine" role="search" className="cc-noprint mb-3 flex flex-wrap items-end gap-2 text-xs text-cc-ink-2">
          <label className="flex flex-col">Status<select name="status" defaultValue={s("status") ?? ""} className={input}><option value="">Any</option>{EVENT_STATUSES.map((x) => <option key={x}>{x}</option>)}</select></label>
          <label className="flex flex-col">Type<input name="type" defaultValue={s("type") ?? ""} className={input} /></label>
          <label className="flex flex-col">Aggregate id<input name="aggregateId" defaultValue={s("aggregateId") ?? ""} className={input} /></label>
          <button className={btn.secondary}>Filter</button>{s("status") || s("type") || s("aggregateId") ? <Link href="/console/spine" className="text-cc-accent underline">Clear</Link> : null}
        </form>
        <DataTable caption="Events" columns={[{ key: "type", label: "Type" }, { key: "status", label: "Status" }, { key: "lane", label: "Lane" }, { key: "att", label: "Attempts", numeric: true }, { key: "code", label: "Error code" }, { key: "at", label: "Recorded" }, { key: "agg", label: "Aggregate", hidden: true }, { key: "id", label: "Event id", hidden: true }]}
          rows={list.map((e) => ({ id: e.eventId, title: `Event ${e.eventType}`, cells: { type: e.eventType, status: e.status, lane: e.bulk ? "bulk" : "live", att: e.attemptCount, code: e.lastErrorCode, at: when(e.recordedAt), agg: `${e.aggregateType} ${e.aggregateId}`, id: e.eventId },
            detail: [{ label: "Event id", value: e.eventId }, { label: "Type", value: `${e.eventType} v${e.eventVersion}` }, { label: "Aggregate", value: `${e.aggregateType} ${e.aggregateId}` }, { label: "Status", value: e.status }, { label: "Attempts", value: e.attemptCount }, { label: "Error code", value: e.lastErrorCode }, { label: "Processed", value: e.processedAt ? when(e.processedAt) : null }, { label: "Next attempt", value: e.nextAttemptAt ? when(e.nextAttemptAt) : null },
              ...e.deliveries.map((d) => ({ label: `→ ${d.consumerName}`, value: `${d.status} · ${d.attemptCount} attempts${d.lastErrorCode ? ` · ${d.lastErrorCode}` : ""}` }))] }))}
          empty="No events match." />
        <p className="mt-2 text-xs text-cc-ink-3">Statuses: {EVENT_STATUSES.map((x) => <Badge key={x} tone={tone(x) as never}>{x.toLowerCase()}</Badge>)}</p>
      </Section>
      <Section title="Cron and worker runs (7 days)" description="Each tick: its duration, outcome and what it did (counts only). Retention steps are summed under Compliance.">
        <DataTable caption="Ticks" columns={[{ key: "at", label: "Started" }, { key: "job", label: "Job" }, { key: "ms", label: "Duration (ms)", numeric: true }, { key: "out", label: "Outcome" }, { key: "ev", label: "Events dispatched", numeric: true }]}
          rows={jobs.runs.map((r) => ({ id: r.id, cells: { at: when(r.startedAt), job: r.job, ms: r.durationMs, out: r.outcome === "OK" ? "ok" : `failed (${r.errorCode ?? "?"})`, ev: Number((r.counts as Record<string, number>)["events.claimed"] ?? 0) },
            detail: Object.entries(r.counts as Record<string, number>).filter(([, v]) => v).slice(0, 40).map(([k, v]) => ({ label: k, value: v })) }))} pageSize={15} empty="No ticks recorded in 7 days: is the cron caller running?" />
      </Section>
    </div>
  );
}
