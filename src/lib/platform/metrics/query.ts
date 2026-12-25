import { prisma } from "@/lib/db";
import { indiaDay } from "./rollup";
import { suppressBreakdown, suppressSeries, showCount, type Shown, type ShownCell } from "./suppress";

/**
 * Console 2 (§12): what every screen reads. Only the rollup tables (never a clinical or person table), with the
 * range, the previous period of the same length, and filters; every breakdown and series suppressed (§11) here,
 * server-side, before it reaches a page or an export.
 */
export const RANGES = { today: 1, "7d": 7, "30d": 30, "90d": 90, "12m": 365 } as const;
export type RangeKey = keyof typeof RANGES | "custom";
export interface Range { key: RangeKey; from: Date; to: Date; days: number; prevFrom: Date; prevTo: Date; label: string }
export type Filters = Partial<Record<"organizationId" | "facilityId" | "state" | "city" | "language" | "role", string>>;
export const FILTER_KEYS = ["organizationId", "facilityId", "state", "city", "language", "role"] as const;

/** From the URL: ?range=7d, or ?range=custom&from=YYYY-MM-DD&to=YYYY-MM-DD (India dates, inclusive). */
export function parseRange(q: Record<string, string | string[] | undefined>, now = new Date()): Range {
  const s = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : undefined);
  let key = (s("range") ?? "30d") as RangeKey;
  let from: Date, to: Date;
  const today = indiaDay(now).date;
  if (key === "custom" && /^\d{4}-\d{2}-\d{2}$/.test(s("from") ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(s("to") ?? "")) {
    from = new Date(`${s("from")}T00:00:00Z`); to = new Date(`${s("to")}T00:00:00Z`);
    if (to < from) [from, to] = [to, from];
    if (to > today) to = today;
  } else {
    if (!(key in RANGES)) key = "30d";
    const days = RANGES[key as keyof typeof RANGES];
    to = today; from = new Date(today.getTime() - (days - 1) * 86_400_000);
  }
  const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
  const prevTo = new Date(from.getTime() - 86_400_000), prevFrom = new Date(prevTo.getTime() - (days - 1) * 86_400_000);
  const d = (x: Date) => x.toISOString().slice(0, 10);
  return { key, from, to, days, prevFrom, prevTo, label: days === 1 ? d(to) : `${d(from)} to ${d(to)}` };
}
export function parseFilters(q: Record<string, string | string[] | undefined>): Filters {
  const f: Filters = {};
  for (const k of FILTER_KEYS) { const v = q[k]; if (typeof v === "string" && v && v.length <= 80) f[k] = v; }
  return f;
}

type Row = { day: Date; dims: Record<string, string>; value: bigint; sum: bigint | null };
async function load(metric: string, from: Date, to: Date, filters: Filters, where: Record<string, string> = {}): Promise<Row[]> {
  const rows = (await prisma.platformMetricDaily.findMany({ where: { metric, day: { gte: from, lte: to } }, select: { day: true, dims: true, value: true, sum: true } })) as unknown as Row[];
  const want = { ...filters, ...where } as Record<string, string>;
  // A filter applies only where the metric has that dimension.
  return rows.filter((r) => Object.entries(want).every(([k, v]) => !(k in r.dims) || r.dims[k] === v));
}

/** Point-in-time metrics (accounts, doctors, households…) are read on the last day; flows are summed over the days. */
import { SNAPSHOT_CC } from "./definitionsCc";
export const SNAPSHOT = new Set([...SNAPSHOT_CC, "orgs.byStatus", "hospitals.byStage", "providers.byKind", "doctors.verified", "doctors.byLanguage", "doctors.queue", "doctors.complete", "patients.accounts", "households.members", "app.language", "patients.active", "persons.closing", "consents", "cohort.retained", "staff.weeklyActive", "ai.facilityBudget", "ai.providerLastOk"]);

function aggregate(rows: Row[], metric: string, to: Date) {
  const use = SNAPSHOT.has(metric) ? rows.filter((r) => r.day.getTime() === Math.max(...rows.map((x) => x.day.getTime()), 0) && r.day <= to) : rows;
  return use;
}

export async function total(metric: string, r: Range, filters: Filters = {}, where: Record<string, string> = {}): Promise<{ value: Shown; prev: Shown; raw: number; prevRaw: number; sum: Shown; change: number | null }> {
  const cur = aggregate(await load(metric, r.from, r.to, filters, where), metric, r.to);
  const prev = aggregate(await load(metric, r.prevFrom, r.prevTo, filters, where), metric, r.prevTo);
  const v = cur.reduce((a, x) => a + Number(x.value), 0), p = prev.reduce((a, x) => a + Number(x.value), 0);
  return { value: showCount(v), prev: showCount(p), raw: v, prevRaw: p, sum: v > 0 && v < 5 ? "<5" : cur.reduce((a, x) => a + Number(x.sum ?? 0), 0), change: p > 0 && v >= 5 && p >= 5 ? Math.round(((v - p) / p) * 1000) / 10 : null };
}

/** One point per day (flows) or the daily value (snapshots), suppressed. */
export async function series(metric: string, r: Range, filters: Filters = {}, where: Record<string, string> = {}) {
  const rows = await load(metric, r.from, r.to, filters, where);
  const by = new Map<string, { value: number; sum: number }>();
  for (let t = r.from.getTime(); t <= r.to.getTime(); t += 86_400_000) by.set(new Date(t).toISOString().slice(0, 10), { value: 0, sum: 0 });
  for (const x of rows) { const k = x.day.toISOString().slice(0, 10); const p = by.get(k); if (p) { p.value += Number(x.value); p.sum += Number(x.sum ?? 0); } }
  return suppressSeries([...by].map(([t, p]) => ({ t, value: p.value, sum: p.sum })));
}

/** A breakdown by one dimension over the range, suppressed (with the complementary rule). */
export async function breakdown(metric: string, dim: string, r: Range, filters: Filters = {}, where: Record<string, string> = {}): Promise<{ cells: ShownCell[]; total: Shown }> {
  const rows = aggregate(await load(metric, r.from, r.to, filters, where), metric, r.to);
  const by = new Map<string, { value: number; sum: number }>();
  for (const x of rows) { const k = x.dims[dim] ?? "unknown"; const p = by.get(k) ?? { value: 0, sum: 0 }; p.value += Number(x.value); p.sum += Number(x.sum ?? 0); by.set(k, p); }
  return suppressBreakdown([...by].sort((a, b) => b[1].value - a[1].value).map(([key, p]) => ({ key, value: p.value, sum: p.sum })));
}

/** When the newest rollup was computed ("as of"). */
export async function freshness(): Promise<Date | null> {
  return (await prisma.platformMetricDaily.findFirst({ orderBy: { computedAt: "desc" }, select: { computedAt: true } }))?.computedAt ?? null;
}

/** Console 3: a snapshot metric's rows as of the newest day in the range (cohorts, weekly staff activity). */
export async function snapshotRows(metric: string, r: Range, filters: Filters = {}): Promise<{ dims: Record<string, string>; value: number; sum?: number }[]> {
  const last = await prisma.platformMetricDaily.findFirst({ where: { metric, day: { lte: r.to } }, orderBy: { day: "desc" }, select: { day: true } });
  if (!last) return [];
  return (await load(metric, last.day, last.day, filters)).map((x) => ({ dims: x.dims, value: Number(x.value), sum: x.sum === null ? undefined : Number(x.sum) }));
}

/** Console 3 (§9): the cohort table: each sign-up week's size and week-1..12 retention, suppressed (a count under 5
 *  is "<5"; a percentage only where both counts behind it are 5 or more). */
export async function cohortTable(r: Range) {
  const rows = await snapshotRows("cohort.retained", r);
  const weeks = [...new Set(rows.map((x) => x.dims.cohortWeek))].sort().reverse();
  return weeks.map((w) => {
    const size = rows.find((x) => x.dims.cohortWeek === w && x.dims.weekOffset === "0")?.value ?? 0;
    const cells = Array.from({ length: 12 }, (_, i) => {
      const x = rows.find((y) => y.dims.cohortWeek === w && y.dims.weekOffset === String(i + 1));
      if (!x) return { count: null as Shown | null, pct: null as string | null };
      return { count: showCount(x.value), pct: size >= 5 && x.value >= 5 ? `${Math.round((x.value / size) * 100)}%` : x.value === 0 && size >= 5 ? "0%" : "—" };
    });
    return { cohortWeek: w, size: showCount(size), cells };
  });
}

/** Console 3: a breakdown keyed on several dimensions at once (e.g. specialty and language), suppressed like any other. */
export async function breakdownKeyed(metric: string, key: (dims: Record<string, string>) => string, r: Range, filters: Filters = {}, top = 10) {
  const rows = aggregate(await load(metric, r.from, r.to, filters), metric, r.to);
  const by = new Map<string, number>();
  for (const x of rows) { const k = key(x.dims); by.set(k, (by.get(k) ?? 0) + Number(x.value)); }
  return suppressBreakdown([...by].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, value]) => ({ key: k, value })), { withTotal: false });
}

/** Console 3: a flow metric's rows over the whole range (each day's rows, not summed by dimension). */
export async function snapshotRowsRange(metric: string, r: Range, filters: Filters = {}) {
  return (await load(metric, r.from, r.to, filters)).map((x) => ({ dims: x.dims, value: Number(x.value), sum: x.sum === null ? undefined : Number(x.sum) }));
}
