import { outboundFetch } from "@/lib/net/outbound";
import { prisma } from "@/lib/db";
import { logError } from "@/lib/safeLog";
import { hourOf } from "./metrics/rollup";

/**
 * Console 3 (§14 i): Vercel deploy history, error trends and latency for the infrastructure screen, imported on the
 * hourly rollup job with a READ-ONLY token. Only when VERCEL_TOKEN and VERCEL_PROJECT_ID are set (and VERCEL_TEAM_ID
 * for a team project); otherwise the screen says "pending: no Vercel token" (docs/RUNBOOK.md §9).
 *
 *   deploys    GET /v6/deployments?projectId=…&limit=50 (Vercel REST API): uid, state, target, url, commit, created
 *   trends     errors and p95 latency for the last hour from VERCEL_OBSERVABILITY_PATH (default below): the response
 *              shape { errors: number, p95Ms: number }. This endpoint is the one to confirm on the first real run
 *              (it's tested here against a mock only).
 *
 * The token is never stored, logged, returned or put in an error: failures are logged by kind only.
 */
export const VERCEL_API = "https://api.vercel.com";
export const DEFAULT_OBSERVABILITY_PATH = "/v1/observability/summary";
type Env = Record<string, string | undefined>;

export function vercelConfigured(env: Env = process.env): boolean {
  return !!env.VERCEL_TOKEN && !!env.VERCEL_PROJECT_ID;
}

const STATES = ["QUEUED", "INITIALIZING", "BUILDING", "READY", "ERROR", "CANCELED"] as const;
const stateOf = (d: { state?: string; readyState?: string }) => { const v = String(d.state ?? d.readyState ?? "").toUpperCase(); return (STATES as readonly string[]).includes(v) ? (v as (typeof STATES)[number]) : "UNKNOWN"; };
interface Deployment { uid: string; createdAt: number; state?: string; readyState?: string; target?: string | null; url?: string | null; meta?: { githubCommitSha?: string } }

export async function importVercel(opts: { env?: Env; fetchImpl?: typeof fetch; now?: Date } = {}): Promise<{ deploys: number; trends: boolean } | null> {
  const env = opts.env ?? process.env;
  if (!vercelConfigured(env)) return null;
  const team = env.VERCEL_TEAM_ID ? `&teamId=${encodeURIComponent(env.VERCEL_TEAM_ID)}` : "";
  const headers = { authorization: `Bearer ${env.VERCEL_TOKEN}` };
  const scrub = (s: string) => (env.VERCEL_TOKEN ? s.split(env.VERCEL_TOKEN).join("[token]") : s);
  let deploys = 0, trends = false;
  try {
    const r = await outboundFetch("VERCEL", `${VERCEL_API}/v6/deployments?projectId=${encodeURIComponent(env.VERCEL_PROJECT_ID!)}&limit=50${team}`, { headers }, { fetchImpl: opts.fetchImpl });
    if (!r.ok) throw new Error(`deployments ${r.status}`);
    const body = (await r.json()) as { deployments?: Deployment[] };
    for (const d of body.deployments ?? []) {
      if (!d.uid || !d.createdAt) continue;
      await prisma.vercelDeployment.upsert({
        where: { uid: d.uid },
        create: { uid: d.uid, createdAt: new Date(d.createdAt), state: stateOf(d), target: d.target?.slice(0, 20) ?? null, url: d.url?.slice(0, 200) ?? null, commitSha: d.meta?.githubCommitSha?.slice(0, 40) ?? null },
        update: { state: stateOf(d), importedAt: new Date() },
      });
      deploys += 1;
    }
  } catch (err) {
    logError("console.vercel.deploys", new Error(scrub(err instanceof Error ? err.message : String(err))));
  }
  try {
    const path = env.VERCEL_OBSERVABILITY_PATH || DEFAULT_OBSERVABILITY_PATH;
    const r = await outboundFetch("VERCEL", `${VERCEL_API}${path}?projectId=${encodeURIComponent(env.VERCEL_PROJECT_ID!)}&since=${encodeURIComponent(new Date((opts.now ?? new Date()).getTime() - 3_600_000).toISOString())}${team}`, { headers }, { fetchImpl: opts.fetchImpl });
    if (!r.ok) throw new Error(`observability ${r.status}`);
    const b = (await r.json()) as { errors?: number; p95Ms?: number };
    const hour = hourOf(opts.now ?? new Date()).start;
    for (const [metric, value] of [["vercel.errors", b.errors], ["vercel.p95", b.p95Ms]] as const) {
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      await prisma.platformMetricHourly.upsert({ where: { metric_hour_dimKey: { metric, hour, dimKey: "{}" } }, create: { metric, hour, dimKey: "{}", dims: {}, value: BigInt(Math.round(value)) }, update: { value: BigInt(Math.round(value)), computedAt: new Date() } });
      trends = true;
    }
  } catch (err) {
    logError("console.vercel.trends", new Error(scrub(err instanceof Error ? err.message : String(err))));
  }
  return { deploys, trends };
}
