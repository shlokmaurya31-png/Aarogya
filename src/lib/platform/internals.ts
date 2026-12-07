import { readFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { fingerprint } from "./scrub";

/**
 * Command centre §18.4: system internals, from Postgres's own catalogues and the console's telemetry tables. Never a
 * person or clinical row: table and index names, sizes, counts and normalised query shapes only. Every query text
 * goes through fingerprint() before it leaves this file (no literal value survives: scrub.test.ts and the gate).
 */
const q = <T>(sql: Prisma.Sql) => prisma.$queryRaw<T[]>(sql);
const n = (v: unknown) => Number(v ?? 0);

export async function tables() {
  const rows = await q<{ t: string; bytes: bigint; live: bigint; dead: bigint; seq: bigint; idx: bigint; vacuumed: Date | null }>(Prisma.sql`
    SELECT relname t, pg_total_relation_size(relid) bytes, n_live_tup live, n_dead_tup dead, seq_scan seq, COALESCE(idx_scan, 0) idx, GREATEST(last_autovacuum, last_vacuum) vacuumed
    FROM pg_stat_user_tables ORDER BY 2 DESC LIMIT 50`);
  // Growth: now against the oldest hourly snapshot in the last 30 days (the db.tableBytes rollup).
  const hist = await prisma.platformMetricHourly.findMany({ where: { metric: "db.tableBytes", hour: { gte: new Date(Date.now() - 30 * 86_400_000) } }, orderBy: { hour: "asc" }, select: { dims: true, value: true } });
  const first = new Map<string, number>();
  for (const h of hist) { const t = (h.dims as Record<string, string>).table; if (!first.has(t)) first.set(t, Number(h.value)); }
  return rows.map((r) => ({ table: r.t, bytes: n(r.bytes), rows: n(r.live), deadRows: n(r.dead), bloatPct: n(r.live) ? Math.round((n(r.dead) / n(r.live)) * 1000) / 10 : 0, seqScans: n(r.seq), indexScans: n(r.idx), lastVacuum: r.vacuumed, growth30d: first.has(r.t) ? n(r.bytes) - (first.get(r.t) ?? 0) : null }));
}

export async function indexes() {
  const rows = await q<{ t: string; i: string; scans: bigint; bytes: bigint }>(Prisma.sql`
    SELECT relname t, indexrelname i, idx_scan scans, pg_relation_size(indexrelid) bytes FROM pg_stat_user_indexes ORDER BY pg_relation_size(indexrelid) DESC LIMIT 60`);
  return rows.map((r) => ({ table: r.t, index: r.i, scans: n(r.scans), bytes: n(r.bytes), unused: n(r.scans) === 0 && n(r.bytes) > 1_000_000 }));
}

/** Slow query fingerprints (pg_stat_statements, when installed) and what's running now (pg_stat_activity), both normalised. */
export async function queries() {
  const ext = await q<{ x: number }>(Prisma.sql`SELECT 1 x FROM pg_extension WHERE extname = 'pg_stat_statements'`);
  let slow: { fingerprint: string; calls: number; meanMs: number; totalMs: number }[] | null = null;
  if (ext.length) {
    try {
      const r = await q<{ query: string; calls: bigint; mean: number; total: number }>(Prisma.sql`SELECT query, calls, mean_exec_time mean, total_exec_time total FROM pg_stat_statements WHERE dbid = (SELECT oid FROM pg_database WHERE datname = current_database()) ORDER BY total_exec_time DESC LIMIT 25`);
      slow = r.map((x) => ({ fingerprint: fingerprint(x.query), calls: n(x.calls), meanMs: Math.round(x.mean * 10) / 10, totalMs: Math.round(x.total) }));
    } catch { slow = null; }
  }
  const running = await q<{ query: string | null; state: string | null; ms: number | null }>(Prisma.sql`
    SELECT query, state, EXTRACT(EPOCH FROM (now() - query_start)) * 1000 ms FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'active' ORDER BY query_start LIMIT 20`);
  return { slow, slowPending: !ext.length, running: running.map((r) => ({ fingerprint: fingerprint(r.query ?? ""), state: r.state ?? "", ms: Math.round(n(r.ms)) })) };
}

export async function connections() {
  const [rows, max] = await Promise.all([
    q<{ state: string | null; c: bigint }>(Prisma.sql`SELECT state, count(*) c FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1`),
    q<{ m: string }>(Prisma.sql`SELECT setting m FROM pg_settings WHERE name = 'max_connections'`),
  ]);
  const by = rows.map((r) => ({ state: r.state ?? "background", count: n(r.c) }));
  const total = by.reduce((a, r) => a + r.count, 0);
  return { byState: by, total, max: n(max[0]?.m), usedPct: n(max[0]?.m) ? Math.round((total / n(max[0]?.m)) * 1000) / 10 : null };
}

export async function migrations() {
  const env = process.env.APP_ENV || process.env.VERCEL_ENV || process.env.NODE_ENV || "unknown";
  const rows = await q<{ name: string; finished: Date | null; rolled: Date | null; started: Date }>(Prisma.sql`SELECT migration_name name, finished_at finished, rolled_back_at rolled, started_at started FROM _prisma_migrations ORDER BY started_at DESC LIMIT 200`).catch(() => []);
  return { environment: env, applied: rows.filter((r) => r.finished && !r.rolled).length, failed: rows.filter((r) => !r.finished && !r.rolled).length, latest: rows.slice(0, 15).map((r) => ({ name: r.name, at: r.finished ?? r.started, ok: !!r.finished && !r.rolled })) };
}

/**
 * Configuration (§18.4): every setting the app reads, as set or not set. A value is shown ONLY for the names on
 * SAFE_TO_SHOW (switches, modes, providers, non-secret versions). Everything else, secrets first, never: the gate puts
 * a canary value in a secret and checks every console response.
 */
export const SAFE_TO_SHOW = new Set(["NODE_ENV", "APP_ENV", "VERCEL_ENV", "ADMIN_HOST", "AI_REAL_DATA_ENABLED", "AI_PHI_ALLOWED_ANTHROPIC", "AI_PHI_ALLOWED_VOYAGE", "CLINICAL_DATA_MODE", "AI_PROVIDER", "ENABLE_DEV_VERIFICATION", "ABDM_ENVIRONMENT", "STORAGE_DRIVER", "STORAGE_S3_REGION", "STORAGE_S3_FORCE_PATH_STYLE", "STORAGE_S3_BUCKET_PER_LOGICAL", "STORAGE_S3_CHECKSUMS", "BILLING_PROVIDER", "ALLOW_DATABASE_SEED", "SMS_PROVIDER", "WHATSAPP_PROVIDER", "EMAIL_PROVIDER", "MFA_ENCRYPTION_KEY_VERSION", "EVENT_IMPORT_LANE_CONCURRENCY", "ABDM_REQUEST_TIMEOUT_MS"]);
const KNOWN = ["AUTH_SECRET", "DATABASE_URL", "DIRECT_URL", "CRON_SECRET", "ANTHROPIC_API_KEY", "VOYAGE_API_KEY", "RESEND_API_KEY", "EMAIL_FROM", "MSG91_AUTH_KEY", "STORAGE_SIGNING_KEY", "SCAN_SHARE_QR_SECRET", "TRUSTED_PROXY_HOPS", "BILLING_TEST_PROVIDERS", "STORAGE_S3_BUCKET", "STORAGE_S3_ACCESS_KEY_ID", "STORAGE_S3_SECRET_ACCESS_KEY", "STORAGE_S3_ENDPOINT", "STORAGE_S3_KEY_PREFIX", "APP_BASE_URL", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET", "ABDM_BASE_URL", "ABDM_CLIENT_ID", "ABDM_CLIENT_SECRET", "ABDM_CALLBACK_BASE_URL", "ABDM_CALLBACK_TOKEN", "ABDM_CLIENT_CERT_PATH", "ABDM_CLIENT_KEY_PATH", "ABDM_CA_BUNDLE_PATH", "INSURANCE_CARD_KEY_1", "AI_TEXT_KEY_1", "VERCEL_TOKEN", "VERCEL_PROJECT_ID", "VERCEL_TEAM_ID", "GITHUB_TOKEN", "GITHUB_REPOSITORY", "CI_IMPORT_TOKEN"];
export function configuration(env: Record<string, string | undefined> = process.env) {
  const versioned = Object.keys(env).filter((k) => /^(MFA_ENCRYPTION_KEY|INSURANCE_CARD_KEY|AI_TEXT_KEY)_\d+$/.test(k));
  const names = [...new Set([...SAFE_TO_SHOW, ...KNOWN, ...versioned])].sort();
  return names.map((name) => {
    const set = !!env[name];
    return { name, set, value: SAFE_TO_SHOW.has(name) && set ? String(env[name]).slice(0, 80) : null, secret: !SAFE_TO_SHOW.has(name) };
  });
}

/** API route metrics measured by CI (perf:gate's .perf-report/latest.json), beside the production import (pending until a Vercel token). */
export async function routeMetrics() {
  try {
    const j = JSON.parse(await readFile(path.join(process.cwd(), ".perf-report", "latest.json"), "utf8")) as { results?: { name?: string; route?: string; p50?: number; p95?: number; p99?: number; budget?: number; errors?: number; n?: number }[]; at?: string };
    return { at: j.at ?? null, routes: (j.results ?? []).map((r) => ({ route: String(r.route ?? r.name ?? ""), p50: r.p50 ?? null, p95: r.p95 ?? null, p99: r.p99 ?? null, budget: r.budget ?? null, calls: r.n ?? null, errors: r.errors ?? null })) };
  } catch { return { at: null, routes: [] }; }
}

export async function errorGroups(take = 100) {
  return prisma.platformErrorGroup.findMany({ orderBy: { lastSeenAt: "desc" }, take, select: { id: true, kind: true, route: true, errorClass: true, fingerprint: true, count: true, firstSeenAt: true, lastSeenAt: true } });
}

export async function storage() {
  const rows = await prisma.platformMetricDaily.findMany({ where: { metric: "storage.objects" }, orderBy: { day: "desc" }, take: 10, select: { day: true, dims: true, value: true, sum: true } });
  const last = rows[0]?.day;
  return rows.filter((r) => last && r.day.getTime() === last.getTime()).map((r) => ({ bucket: (r.dims as Record<string, string>).bucket, objects: Number(r.value), bytes: r.sum === null ? null : Number(r.sum) }));
}
