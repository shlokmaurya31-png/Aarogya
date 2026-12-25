import { prisma } from "@/lib/db";
import { DAILY as DAILY_BASE, HOURLY, type Bucket, type Dims, type MetricRow } from "./definitions";
import { DAILY_CC, DAILY_CC_SECURITY, DAILY_CC_SYSTEM, HOURLY_CC } from "./definitionsCc";

/** Every daily metric: Console 2/3 and the command centre (§18). A null result keeps the stored day (a snapshot). */
export const DAILY: Record<string, (b: Bucket) => Promise<MetricRow[] | null>> = { ...DAILY_BASE, ...DAILY_CC, ...DAILY_CC_SYSTEM, ...DAILY_CC_SECURITY };
const HOURLY_ALL = { ...HOURLY, ...HOURLY_CC };

/**
 * Console 2 (§10): rollups are COMPUTED, not incremented. Each (metric, bucket) is recomputed from its source and
 * replaces what was there: upserted by (metric, bucket, dimKey), with dimension values that vanished deleted, in one
 * transaction per metric and bucket. So a re-run, a redelivered event or a backfill changes nothing.
 */
const IST_MS = 330 * 60_000;
export function dimKey(d: Dims): string {
  return JSON.stringify(Object.fromEntries(Object.keys(d).sort().map((k) => [k, d[k]])));
}
/** The India day containing `at`, as [start, end) instants and the date (UTC midnight of the India date). */
export function indiaDay(at: Date): Bucket & { date: Date } {
  const local = new Date(at.getTime() + IST_MS);
  const date = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  const start = new Date(date.getTime() - IST_MS);
  return { start, end: new Date(start.getTime() + 86_400_000), date };
}
export function hourOf(at: Date): Bucket {
  const start = new Date(Math.floor(at.getTime() / 3_600_000) * 3_600_000);
  return { start, end: new Date(start.getTime() + 3_600_000) };
}

async function replace(table: "daily" | "hourly", metric: string, bucket: Date, rows: MetricRow[]) {
  const keyed = new Map<string, MetricRow>();
  for (const r of rows) {
    const k = dimKey(r.dims);
    const prev = keyed.get(k);
    keyed.set(k, prev ? { dims: r.dims, value: prev.value + r.value, sum: (prev.sum ?? 0) + (r.sum ?? 0) } : r);
  }
  await prisma.$transaction(async (tx) => {
    if (table === "daily") {
      await tx.platformMetricDaily.deleteMany({ where: { metric, day: bucket, dimKey: { notIn: [...keyed.keys()] } } });
      for (const [k, r] of keyed) {
        const data = { dims: r.dims, value: BigInt(Math.round(r.value)), sum: r.sum === undefined ? null : BigInt(Math.round(r.sum)) };
        await tx.platformMetricDaily.upsert({ where: { metric_day_dimKey: { metric, day: bucket, dimKey: k } }, create: { metric, day: bucket, dimKey: k, ...data }, update: { ...data, computedAt: new Date() } });
      }
    } else {
      await tx.platformMetricHourly.deleteMany({ where: { metric, hour: bucket, dimKey: { notIn: [...keyed.keys()] } } });
      for (const [k, r] of keyed) {
        const data = { dims: r.dims, value: BigInt(Math.round(r.value)), sum: r.sum === undefined ? null : BigInt(Math.round(r.sum)) };
        await tx.platformMetricHourly.upsert({ where: { metric_hour_dimKey: { metric, hour: bucket, dimKey: k } }, create: { metric, hour: bucket, dimKey: k, ...data }, update: { ...data, computedAt: new Date() } });
      }
    }
  });
}

/** Recompute every daily metric for the India day containing `at`. */
export async function rollupDay(at: Date, metrics = Object.keys(DAILY)): Promise<number> {
  const d = indiaDay(at);
  let written = 0;
  for (const m of metrics) { const r = await DAILY[m](d); if (r === null) continue; await replace("daily", m, d.date, r); written += r.length; }
  return written;
}

/** Recompute the hourly metrics for the hour containing `at` (snapshots only when it's the current hour). */
export async function rollupHour(at: Date, now = new Date()): Promise<number> {
  const h = hourOf(at);
  const current = h.start.getTime() === hourOf(now).start.getTime();
  let written = 0;
  for (const m of Object.keys(HOURLY_ALL)) {
    const r = await HOURLY_ALL[m](h, current);
    if (!current && !r.length && (m === "outbox.backlog" || m === "db.bytes" || m === "db.tableBytes")) continue; // never erase a snapshot taken then
    await replace("hourly", m, h.start, r);
    written += r.length;
  }
  return written;
}

/** The job behind MetricsRollupRequested: this hour and the last, today and yesterday. */
export async function rollupRecent(now = new Date()): Promise<{ rows: number }> {
  let rows = await rollupHour(now, now);
  rows += await rollupHour(new Date(now.getTime() - 3_600_000), now);
  rows += await rollupDay(now);
  rows += await rollupDay(new Date(now.getTime() - 86_400_000));
  return { rows };
}

/** Backfill: every India day from `from` to `to`, oldest first (resumable: re-running a day is harmless). */
export async function backfillDays(from: Date, to = new Date(), onDay?: (d: Date) => void): Promise<number> {
  let days = 0;
  for (let t = indiaDay(from).start.getTime(); t <= to.getTime(); t += 86_400_000) {
    await rollupDay(new Date(t + 1)); days += 1; onDay?.(new Date(t));
  }
  return days;
}
