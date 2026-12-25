import { consoleOrRedirect } from "@/lib/platform/page";
import * as sys from "@/lib/platform/internals";
import { recentJobs, renderedAt } from "@/lib/platform/jobRuns";
import { Badge, EmptyState, Grid, KpiRow, KpiTile, PageHeader, PendingState, Section, bytes } from "@/components/console/ds";
import { DataTable } from "@/components/console/ds/DataTable";
import { LiveRefresh } from "@/components/console/shell/LiveRefresh";
import { when } from "@/components/console/ui";

/** Command centre §18.4: database, queries, connections, migrations, configuration, routes, errors, storage and jobs.
 *  Postgres catalogues and the console's telemetry only; query texts normalised; secrets as set / not set. */
export default async function Internals() {
  await consoleOrRedirect();
  const [tables, idx, qs, conns, migs, routes, errors, store, jobs] = await Promise.all([
    sys.tables(), sys.indexes(), sys.queries(), sys.connections(), sys.migrations(), sys.routeMetrics(), sys.errorGroups(), sys.storage(), recentJobs(24),
  ]);
  const config = sys.configuration();
  const dbBytes = tables.reduce((a, t) => a + t.bytes, 0);
  return (
    <div className="space-y-5">
      <PageHeader title="System internals" intro="Database tables, indexes, slow and running queries (normalised: no literal values), connections, migrations, configuration (secrets only as set or not set), API route timings, grouped errors (scrubbed), storage and background jobs." actions={<LiveRefresh renderedAt={renderedAt()} />} />
      <KpiRow label="System key figures">
        <KpiTile label="Database (top 50 tables)" value={bytes(dbBytes)} />
        <KpiTile label="Connections" value={conns.total} hint={conns.max ? `of ${conns.max} (${conns.usedPct}%)` : undefined} goodWhen="down" />
        <KpiTile label="Migrations applied" value={migs.applied} hint={`${migs.environment}${migs.failed ? ` · ${migs.failed} failed` : ""}`} />
        <KpiTile label="Error groups (30 days)" value={errors.length} goodWhen="down" />
        <KpiTile label="Unused large indexes" value={idx.filter((i) => i.unused).length} goodWhen="down" />
        <KpiTile label="Ticks in 24 h" value={jobs.runs.length} hint={`${jobs.failed} failed`} />
      </KpiRow>
      <Section title="Tables" description="Size, rows, dead rows (the bloat estimate), scans and 30-day growth">
        <DataTable caption="Tables" testId="internals-tables" columns={[{ key: "t", label: "Table" }, { key: "size", label: "Size" }, { key: "rows", label: "Rows", numeric: true }, { key: "bloat", label: "Dead rows %", numeric: true }, { key: "growth", label: "Growth 30 d" }, { key: "seq", label: "Seq scans", numeric: true, hidden: true }, { key: "idx", label: "Index scans", numeric: true, hidden: true }]}
          rows={tables.map((t) => ({ id: t.table, cells: { t: t.table, size: bytes(t.bytes), rows: t.rows, bloat: t.bloatPct, growth: t.growth30d === null ? "—" : bytes(t.growth30d), seq: t.seqScans, idx: t.indexScans }, detail: [{ label: "Size", value: bytes(t.bytes) }, { label: "Rows", value: t.rows }, { label: "Dead rows", value: t.deadRows }, { label: "Sequential scans", value: t.seqScans }, { label: "Index scans", value: t.indexScans }, { label: "Last vacuum", value: t.lastVacuum ? when(t.lastVacuum) : null }] }))} />
      </Section>
      <Grid>
        <Section title="Indexes" description="Largest first; unused indexes over 1 MB flagged">
          <DataTable caption="Indexes" columns={[{ key: "i", label: "Index" }, { key: "t", label: "Table" }, { key: "s", label: "Size" }, { key: "n", label: "Scans", numeric: true }, { key: "u", label: "Flag" }]} rows={idx.map((i) => ({ id: i.index, cells: { i: i.index, t: i.table, s: bytes(i.bytes), n: i.scans, u: i.unused ? "unused" : "" } }))} pageSize={10} />
        </Section>
        <Section title="Connections" description="This database's connections by state">
          <DataTable caption="Connections by state" columns={[{ key: "s", label: "State" }, { key: "n", label: "Connections", numeric: true }]} rows={conns.byState.map((c) => ({ id: c.state, cells: { s: c.state, n: c.count } }))} />
        </Section>
      </Grid>
      <Section title="Slow query fingerprints" description="Every literal replaced by ?; capped at 300 characters" testId="slow-queries">
        {qs.slowPending ? <PendingState what="pg_stat_statements is not installed on this database" how="Supabase: Database → Extensions → pg_stat_statements. Locally it needs shared_preload_libraries. Running queries below are normalised the same way." />
          : <DataTable caption="Slow queries" columns={[{ key: "f", label: "Fingerprint" }, { key: "c", label: "Calls", numeric: true }, { key: "m", label: "Mean ms", numeric: true }, { key: "t", label: "Total ms", numeric: true }]} rows={(qs.slow ?? []).map((x, i) => ({ id: String(i), cells: { f: x.fingerprint, c: x.calls, m: x.meanMs, t: x.totalMs } }))} />}
        <h3 className="mt-4 text-sm font-semibold text-cc-ink">Running now</h3>
        <ul className="mt-1 space-y-1 text-xs" data-testid="running-queries">{qs.running.length ? qs.running.map((r, i) => <li key={i} className="break-all"><code className="text-cc-ink-2">{r.fingerprint}</code> <span className="text-cc-ink-3">{r.ms} ms</span></li>) : <li className="text-cc-ink-3">Nothing running.</li>}</ul>
      </Section>
      <Grid>
        <Section title="Migrations" description={`This environment: ${migs.environment}. Other environments show on their own console.`}>
          <ul className="space-y-1 text-sm">{migs.latest.map((m) => <li key={m.name} className="flex justify-between gap-2"><code className="truncate text-xs">{m.name}</code>{m.ok ? <Badge tone="good">applied</Badge> : <Badge tone="bad">failed</Badge>}</li>)}</ul>
        </Section>
        <Section title="Configuration" description="Secrets never shown: only whether each is set" testId="configuration">
          <DataTable caption="Configuration" columns={[{ key: "n", label: "Setting" }, { key: "s", label: "Set" }, { key: "v", label: "Value" }]} rows={config.map((c) => ({ id: c.name, cells: { n: c.name, s: c.set ? "set" : "not set", v: c.secret ? (c.set ? "hidden (secret)" : "—") : c.value } }))} pageSize={15} />
        </Section>
      </Grid>
      <Section title="API routes" description="Calls, p50 / p95 / p99 and errors per route. Production numbers need the Vercel import; CI's perf:gate measurements are shown meanwhile.">
        {routes.routes.length ? <DataTable caption="API routes (perf:gate)" columns={[{ key: "r", label: "Route" }, { key: "p50", label: "p50 ms", numeric: true }, { key: "p95", label: "p95 ms", numeric: true }, { key: "p99", label: "p99 ms", numeric: true }, { key: "b", label: "Budget", numeric: true }]} rows={routes.routes.map((r) => ({ id: r.route, cells: { r: r.route, p50: r.p50, p95: r.p95, p99: r.p99, b: r.budget } }))} />
          : <PendingState what="No route measurements yet" how="Production: set a read-only VERCEL_TOKEN (RUNBOOK §9). CI: perf:gate writes .perf-report/latest.json, shown here once deployed with the build." />}
      </Section>
      <Section title="Errors" description="Grouped by kind, route and class; the message is never stored, only a fingerprint of its scrubbed shape" testId="error-groups">
        {errors.length ? <DataTable caption="Error groups" columns={[{ key: "r", label: "Where" }, { key: "c", label: "Class" }, { key: "f", label: "Shape" }, { key: "n", label: "Count", numeric: true }, { key: "l", label: "Last seen" }]} rows={errors.map((e) => ({ id: e.id, cells: { r: e.route, c: e.errorClass, f: e.fingerprint, n: e.count, l: when(e.lastSeenAt) }, detail: [{ label: "Kind", value: e.kind }, { label: "Route", value: e.route }, { label: "Class", value: e.errorClass }, { label: "Shape fingerprint", value: e.fingerprint }, { label: "Count", value: e.count }, { label: "First seen", value: when(e.firstSeenAt) }, { label: "Last seen", value: when(e.lastSeenAt) }] }))} />
          : <EmptyState title="No errors recorded in 30 days" />}
      </Section>
      <Grid>
        <Section title="Storage" description="Objects by bucket (bytes where the app records them; Supabase Storage has the full figure)">
          {store.length ? <DataTable caption="Storage" columns={[{ key: "b", label: "Bucket" }, { key: "o", label: "Objects", numeric: true }, { key: "s", label: "Size" }]} rows={store.map((x) => ({ id: x.bucket, cells: { b: x.bucket, o: x.objects, s: x.bytes === null ? "—" : bytes(x.bytes) } }))} /> : <EmptyState title="No storage rollup yet">It runs with the hourly metrics job.</EmptyState>}
        </Section>
        <Section title="Background jobs (24 h)" description="Ticks; the event explorer has the full history">
          <p className="text-sm text-cc-ink">{jobs.runs.length} ticks, {jobs.failed} failed, p95 {jobs.p95Ms} ms, last good {jobs.lastOk ? when(jobs.lastOk) : "never"}.</p>
        </Section>
      </Grid>
    </div>
  );
}
