import Link from "next/link";
import type { ReactNode } from "react";
import { KpiTile, EmptyState, Badge } from "./ds";
import { ChartCard } from "./ds/ChartCard";
import { TILES, type TileMeta } from "@/lib/platform/tiles";
import { overviewData } from "@/lib/platform/metrics/screens";
import { pendingActions } from "@/lib/platform/views";
import { notices } from "@/lib/platform/notifications";
import { opsData, patientPlatformData, type OpsSummary } from "@/lib/platform/metrics/screensCc";
import { OPS_MEASURES, OpsTable } from "./OpsView";
import { spineOverview } from "@/lib/platform/spine";
import { connections, errorGroups } from "@/lib/platform/internals";
import { securityPosture } from "@/lib/platform/securityPosture";
import { engineeringData } from "@/lib/platform/engineering";
import { costAgainstBudget } from "@/lib/platform/business";
import { complianceCc } from "@/lib/platform/complianceCc";
import type { Filters, Range } from "@/lib/platform/metrics/query";
import type { Shown } from "@/lib/platform/metrics/suppress";

/**
 * Command centre §17.4: the home dashboard's tiles. Each source loads once per render, and only when a pinned tile
 * needs it. Every number here comes from a suppressed builder (§11): "<5" passes through as text.
 */
type Ctx = { range: Range; filters: Filters; link: (p: string) => string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Sources = Record<string, (c: Ctx) => Promise<any>>;
export const SOURCES: Sources = {
  overview: (c) => overviewData(c.range, c.filters),
  pending: () => pendingActions(),
  notices: () => notices(),
  ops: (c) => opsData(c.range, c.filters),
  pp: (c) => patientPlatformData(c.range, c.filters),
  spine: (c) => spineOverview(c.range),
  sys: async () => ({ conns: await connections(), errors: (await errorGroups(500)).length }),
  sec: (c) => securityPosture(c.range),
  eng: () => engineeringData(30),
  biz: (c) => costAgainstBudget(c.range.to),
  comp: () => complianceCc(),
};

const v = (x: Shown) => x as number | string;
const pts = (s: { t: string; value: Shown }[]) => s.map((p) => (typeof p.value === "number" ? p.value : null));
const series = (s: { t: string; value: Shown }[]) => s.map((p) => ({ t: p.t, value: p.value }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Render = (d: any, m: TileMeta, c: Ctx) => ReactNode;
const kpi = (pick: (t: Record<string, unknown>, d: { trends: Record<string, { t: string; value: Shown }[]> }) => { value: number | string; prev?: number | string; change?: number | null; spark?: (number | null)[]; unit?: "usd" | "pct"; goodWhen?: "up" | "down" }): Render =>
  function renderKpi(d, m, c) { const k = pick(d.tiles, d); return <KpiTile label={m.title} href={c.link(m.href)} {...k} testId={LEGACY_IDS[m.id] ?? `tile-${m.id}`} />; };
// Console 2's test ids for the same tiles (the overview journeys find them by these).
const LEGACY_IDS: Record<string, string> = { "kpi.organisations": "kpi-organisations", "kpi.hospitalsLive": "kpi-hospitals-live", "kpi.doctors": "kpi-doctors", "kpi.accounts": "kpi-accounts", "kpi.aiQuestions": "kpi-ai", "kpi.launchBlockers": "kpi-launch" };
const trio = (x: { value: Shown; prev: Shown; change: number | null }) => ({ value: v(x.value), prev: v(x.prev), change: x.change });

function opsKpi(key: keyof OpsSummary): Render {
  return function renderOps(d: Awaited<ReturnType<typeof opsData>>, m, c) {
    const meas = OPS_MEASURES.find((x) => x.key === key)!;
    const fmt = (v: unknown) => (typeof v !== "number" ? (v as string | null) : meas.unit === "min" ? `${v} min` : meas.unit === "pct" ? `${v}%` : meas.unit === "inr" ? `₹${Math.round(v / 100).toLocaleString("en-IN")}` : v);
    const a = d.all[key], p = d.prev[key];
    return <KpiTile label={m.title} value={fmt(a)} prev={fmt(p)} change={typeof a === "number" && typeof p === "number" && p > 0 ? Math.round(((a - p) / p) * 1000) / 10 : null} goodWhen={meas.goodWhen} href={c.link(m.href)} testId={`tile-${m.id}`} />;
  };
}

export const RENDER: Record<string, Render> = {
  ...Object.fromEntries((["opdVisits", "opdWaitAvg", "edTriageAvg", "bedOccupancy", "otUtilisation", "labTatAvg", "criticalAckAvg", "medRoundCompletion", "noShowRate", "billsRaisedMinor"] as (keyof OpsSummary)[]).map((k) => [`ops.${k}`, opsKpi(k)])),
  "ops.byHospital": (d: Awaited<ReturnType<typeof opsData>>, _m, c) => <OpsTable caption="Operations by hospital" rows={d.rows} hrefFor={(k) => c.link(`/console/operations/${k}`)} testId="tile-ops-table" />,
  "spine.dead": (d, m, c) => <KpiTile label={m.title} value={d.dead} goodWhen="down" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "spine.liveLag": (d, m, c) => <KpiTile label={m.title} value={Math.round(d.lanes[0].oldestSeconds / 60)} unit="min" hint={`${d.lanes[0].waiting} waiting`} goodWhen="down" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "spine.chart": (d, m) => <ChartCard title={m.title} data={d.perDay} series={[{ key: "value", label: "Events" }]} testId={`tile-${m.id}`} />,
  "sys.connections": (d, m, c) => <KpiTile label={m.title} value={d.conns.total} hint={d.conns.max ? `of ${d.conns.max}` : undefined} href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "sys.errors": (d, m, c) => <KpiTile label={m.title} value={d.errors} goodWhen="down" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "sec.asvs": (d, m, c) => <KpiTile label={m.title} value={d.asvs?.fail ?? null} goodWhen="down" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "sec.rateLimits": (d, m, c) => <KpiTile label={m.title} value={d.hits.byPrefix.reduce((a: number, h: { hits: number }) => a + h.hits, 0)} goodWhen="down" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "sec.passkeys": (d, m, c) => <KpiTile label={m.title} value={d.passkeys.reduce((a: number, r: { withKey: number }) => a + r.withKey, 0)} href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "eng.passRate": (d, m, c) => <KpiTile label={m.title} value={d.passRate} unit="pct" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "eng.flaky": (d, m, c) => <KpiTile label={m.title} value={d.flakyGates} goodWhen="down" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "biz.cost": (d, m, c) => <KpiTile label={m.title} value={`$${d.actual}`} href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "biz.forecast": (d, m, c) => <KpiTile label={m.title} value={`$${d.forecast}`} hint={d.budget ? `budget $${d.budget}` : "no budget set"} goodWhen="down" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "comp.blocking": (d, m, c) => <KpiTile label={m.title} value={d.trackers.reduce((a: number, t: { blockingOpen: number }) => a + t.blockingOpen, 0)} goodWhen="down" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "pp.linkSuccess": (d: Awaited<ReturnType<typeof patientPlatformData>>, m, c) => <KpiTile label={m.title} value={d.linkSuccess} unit="pct" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "pp.dsr": (d: Awaited<ReturnType<typeof patientPlatformData>>, m, c) => <KpiTile label={m.title} value={d.dsr.total} goodWhen="down" href={c.link(m.href)} testId={`tile-${m.id}`} />,
  "kpi.organisations": kpi((t) => ({ value: t.organisations as number })),
  "kpi.hospitalsLive": kpi((t) => ({ value: t.hospitalsLive as number })),
  "kpi.hospitalsPilot": kpi((t) => ({ value: t.hospitalsPilot as number })),
  "kpi.hospitalsOnboarding": kpi((t) => ({ value: t.hospitalsOnboarding as number })),
  "kpi.doctors": kpi((t) => trio(t.doctors as never)),
  "kpi.accounts": kpi((t, d) => ({ ...trio(t.accounts as never), spark: pts(d.trends.accounts) })),
  "kpi.wau": kpi((t) => trio(t.wau as never)),
  "kpi.uploads": kpi((t, d) => ({ ...trio(t.uploads as never), spark: pts(d.trends.uploads) })),
  "kpi.aiQuestions": kpi((t, d) => ({ ...trio(t.aiQuestions as never), spark: pts(d.trends.ai) })),
  "kpi.aiCost": kpi((t) => ({ value: v(t.aiCostMicroUsd as Shown), unit: "usd" })),
  "kpi.errorRate": kpi((t) => ({ value: t.errorRate as number, unit: "pct", goodWhen: "down" })),
  "kpi.incidents": kpi((t) => ({ value: t.openIncidents as number, goodWhen: "down" })),
  "kpi.launchBlockers": kpi((t) => ({ value: t.launchBlockers as number, goodWhen: "down" })),
  "chart.signups": (d, m) => <ChartCard title={m.title} data={series(d.trends.accounts)} series={[{ key: "value", label: "Sign-ups" }]} testId={`tile-${m.id}`} />,
  "chart.uploads": (d, m) => <ChartCard title={m.title} kind="bar" data={series(d.trends.uploads)} series={[{ key: "value", label: "Uploads" }]} testId={`tile-${m.id}`} />,
  "chart.ai": (d, m) => <ChartCard title={m.title} data={series(d.trends.ai)} series={[{ key: "value", label: "Questions" }]} testId={`tile-${m.id}`} />,
  "list.alerts": (d: Awaited<ReturnType<typeof notices>>, m) => {
    const alerts = d.filter((n) => n.kind === "alert" || n.kind === "approval");
    return (
      <section aria-label={m.title} data-testid="alerts-strip" className={`h-full rounded-lg border p-3 text-sm ${alerts.length ? "border-cc-bad bg-cc-bad-tint text-cc-bad" : "border-cc-good bg-cc-good-tint text-cc-good"}`}>
        <h2 className="mb-1 text-sm font-semibold">{alerts.length ? `${alerts.length} alert${alerts.length === 1 ? "" : "s"}` : "No alerts"}</h2>
        {alerts.length ? <ul className="space-y-0.5">{alerts.slice(0, 6).map((a) => <li key={a.id}><Link href={a.href} className="underline-offset-2 hover:underline">{a.title}</Link></li>)}</ul> : <p>Dead letters, outbox, incidents, lockouts and approvals are all clear.</p>}
      </section>
    );
  },
  "list.approvals": (d: Awaited<ReturnType<typeof pendingActions>>, m) => (
    <section aria-label={m.title} className="h-full rounded-lg border border-cc-line bg-cc-surface p-3">
      <h2 className="mb-2 text-sm font-semibold text-cc-ink"><Link href={m.href} className="hover:underline">{m.title}</Link></h2>
      {d.length ? <ul className="space-y-1 text-sm">{d.slice(0, 6).map((p) => <li key={p.id} className="flex items-center justify-between gap-2"><span className="truncate text-cc-ink">{p.kind}</span>{p.mode === "SINGLE_OWNER" ? <Badge tone="warn">in {p.minutesLeft} min</Badge> : <Badge tone="info">needs approval</Badge>}</li>)}</ul>
        : <EmptyState title="Nothing waiting" />}
    </section>
  ),
};

/** Renders the pinned tiles: each source loaded once. Unknown or unrenderable ids are skipped. */
export async function renderTiles(ids: string[], c: Ctx): Promise<Record<string, ReactNode>> {
  const metas = ids.map((id) => TILES.find((t) => t.id === id)).filter((m): m is TileMeta => !!m && !!RENDER[m.id]);
  const needed = [...new Set(metas.map((m) => m.source))];
  const loaded = Object.fromEntries(await Promise.all(needed.map(async (s) => [s, await SOURCES[s]?.(c)] as const)));
  return Object.fromEntries(metas.map((m) => [m.id, RENDER[m.id](loaded[m.source], m, c)]));
}
