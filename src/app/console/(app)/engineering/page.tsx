import { consoleOrRedirect } from "@/lib/platform/page";
import { engineeringData } from "@/lib/platform/engineering";
import { Badge, Grid, KpiRow, KpiTile, PageHeader, PendingState, Section } from "@/components/console/ds";
import { ChartCard } from "@/components/console/ds/ChartCard";
import { DataTable } from "@/components/console/ds/DataTable";
import { when } from "@/components/console/ui";

/** Command centre §18.7: CI runs and durations, gate pass rates and flaky gates, test counts, deploys and open PRs. */
export default async function Engineering() {
  await consoleOrRedirect();
  const d = await engineeringData(30);
  return (
    <div className="space-y-5">
      <PageHeader title="Engineering" intro="CI runs and how long they take, every gate's pass rate and the flaky ones (passed and failed on the same commit), test counts, deploys and open pull requests. 30 days." />
      <KpiRow label="Engineering key figures">
        <KpiTile label="Run pass rate" value={d.passRate} unit="pct" testId="eng-pass-rate" />
        <KpiTile label="Flaky gates" value={d.flakyGates} goodWhen="down" />
        <KpiTile label="Gates tracked" value={d.gateCount} />
        <KpiTile label="Tests (latest import)" value={d.testCount} state={d.testCount === null ? "pending" : undefined} />
        <KpiTile label="Deploys (30 days)" value={d.deploys.length} href="/console/infra" />
        <KpiTile label="Open PRs" value={d.github ? d.prs.length : null} state={d.github ? undefined : "pending"} />
      </KpiRow>
      {!d.github ? <PendingState what="CI runs and open PRs: no GitHub token" how="Set a read-only GITHUB_TOKEN (fine-grained: Actions and Pull requests, read) and GITHUB_REPOSITORY=owner/repo in the deployment's environment; the hourly job imports them." testId="github-pending" /> : null}
      <Grid>
        <ChartCard title="CI and verify runs per day" kind="stacked" data={d.perDay.map((p) => ({ t: p.t, ok: p.runs - p.failed, failed: p.failed }))} series={[{ key: "ok", label: "Passed" }, { key: "failed", label: "Failed" }]} />
        <ChartCard title="Median run duration (minutes)" data={d.perDay.map((p) => ({ t: p.t, minutes: p.minutes }))} series={[{ key: "minutes", label: "Minutes" }]} />
      </Grid>
      <Section title="Gates" description="From verify:all history imported by CI (POST /api/console/ci-import) or npm run console:ci-import. Lowest pass rate first." testId="gate-table">
        {d.gateRows.length ? <DataTable caption="Gates" columns={[{ key: "g", label: "Gate" }, { key: "r", label: "Runs", numeric: true }, { key: "p", label: "Pass rate %", numeric: true }, { key: "f", label: "Failures", numeric: true }, { key: "k", label: "Flaky" }, { key: "m", label: "Median s", numeric: true }]}
          rows={d.gateRows.map((g) => ({ id: g.gate, cells: { g: g.gate, r: g.runs, p: g.passRate, f: g.failures, k: g.flaky ? "flaky" : "", m: g.medianMs === null ? null : Math.round(g.medianMs / 100) / 10 } }))} />
          : <PendingState what="No gate history imported yet" how="CI posts each verify:all run's report to /api/console/ci-import when CI_IMPORT_TOKEN is set; locally, npm run console:ci-import." />}
      </Section>
      <Grid>
        <Section title="Recent runs">
          <DataTable caption="Runs" columns={[{ key: "n", label: "Workflow" }, { key: "s", label: "Status" }, { key: "b", label: "Branch" }, { key: "at", label: "Started" }, { key: "d", label: "Minutes", numeric: true }]}
            rows={[...d.ci, ...d.verify].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()).slice(0, 100).map((r) => ({ id: r.id, cells: { n: r.name, s: r.status.toLowerCase(), b: r.branch, at: when(r.startedAt), d: r.durationMs ? Math.round(r.durationMs / 6000) / 10 : null } }))} pageSize={15} empty="No runs imported." />
        </Section>
        <Section title="Open pull requests">
          {d.github ? <ul className="divide-y divide-cc-line text-sm">{d.prs.map((p) => <li key={p.number} className="flex justify-between gap-2 py-2"><a href={p.url} className="text-cc-accent hover:underline" rel="noreferrer">#{p.number} {p.title}</a>{p.draft ? <Badge>draft</Badge> : null}</li>)}</ul>
            : <PendingState what="pending: no GitHub token" how="See above." />}
        </Section>
      </Grid>
      <Section title="Deploys (Vercel)">
        <DataTable caption="Deploys" columns={[{ key: "at", label: "When" }, { key: "s", label: "State" }, { key: "t", label: "Target" }, { key: "c", label: "Commit" }]} rows={d.deploys.map((x) => ({ id: x.uid, cells: { at: when(x.createdAt), s: x.state.toLowerCase(), t: x.target, c: x.commitSha?.slice(0, 7) ?? null } }))} empty="No deploys imported: the Vercel import needs a read-only token (RUNBOOK §9)." />
      </Section>
    </div>
  );
}
