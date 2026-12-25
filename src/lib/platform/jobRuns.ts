import { prisma } from "@/lib/db";

/** Command centre §18.3: background job history (numbers only: no ids, no text). */
function numbers(o: unknown, prefix = "", out: Record<string, number> = {}): Record<string, number> {
  if (typeof o === "number" && Number.isFinite(o)) out[prefix || "value"] = o;
  else if (typeof o === "boolean") out[prefix] = o ? 1 : 0;
  else if (o && typeof o === "object" && !Array.isArray(o)) for (const [k, v] of Object.entries(o)) numbers(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}

export async function recordJobRun(job: string, startedAt: Date, outcome: "OK" | "FAILED", counts: unknown, errorCode?: string) {
  const all = numbers(counts);
  await prisma.platformJobRun.create({ data: { job, startedAt, durationMs: Date.now() - startedAt.getTime(), outcome, counts: Object.fromEntries(Object.entries(all).slice(0, 120)), errorCode: errorCode?.slice(0, 60) ?? null } });
}

export async function purgeJobRuns(now = new Date()) {
  return (await prisma.platformJobRun.deleteMany({ where: { startedAt: { lt: new Date(now.getTime() - 30 * 86_400_000) } } })).count;
}

/** The console's view: runs per job over the range, their durations, failures and the retention steps' totals. */
export async function jobHistory(from: Date, to: Date, take = 200) {
  const runs = await prisma.platformJobRun.findMany({ where: { startedAt: { gte: from, lte: to } }, orderBy: { startedAt: "desc" }, take, select: { id: true, job: true, startedAt: true, durationMs: true, outcome: true, counts: true, errorCode: true } });
  const RETENTION = ["closures.purged", "closures.documentsDeleted", "aiInteractions.textPurged", "aiInteractions.deleted", "sessionsSwept", "failedSignInsPurged", "embeddings.purged", "consents.aiIndexPurged", "retrievalCacheSwept"];
  const totals = Object.fromEntries(RETENTION.map((k) => [k, runs.reduce((a, r) => a + Number((r.counts as Record<string, number>)[k] ?? 0), 0)]));
  return { runs, failed: runs.filter((r) => r.outcome === "FAILED").length, p95Ms: runs.length ? [...runs].map((r) => r.durationMs).sort((a, b) => a - b)[Math.floor(runs.length * 0.95)] ?? 0 : 0, retention: totals, lastOk: runs.find((r) => r.outcome === "OK")?.startedAt ?? null };
}

/** The last `hours` of job history (the screens' window), and the render time for "updated". */
export const recentJobs = (hours: number) => jobHistory(new Date(Date.now() - hours * 3_600_000), new Date());
export const renderedAt = () => new Date().toISOString();
