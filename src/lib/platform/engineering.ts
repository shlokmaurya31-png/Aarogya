import { outboundFetch } from "@/lib/net/outbound";
import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { logError } from "@/lib/safeLog";

/**
 * Command centre §18.7: engineering. Two sources, both optional:
 *
 *   GitHub     CI workflow runs (with duration) and open pull requests, on the hourly rollup job, only with a
 *              READ-ONLY GITHUB_TOKEN and GITHUB_REPOSITORY ("owner/repo"). Never stored, logged or shown; a failed
 *              import is logged by kind only. Without it the screen says "pending: no GitHub token".
 *   .verify-report  each verify:all run's per-gate results, posted by CI to POST /api/console/ci-import with
 *              CI_IMPORT_TOKEN (or imported locally: npm run console:ci-import). Gate pass rates and flaky gates (a
 *              gate that both passed and failed on the same commit) come from these.
 */
type Env = Record<string, string | undefined>;
export const githubConfigured = (env: Env = process.env) => !!env.GITHUB_TOKEN && /^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY ?? "");

const RUN_STATUS = (status: string | null, conclusion: string | null) => {
  if (status === "queued" || status === "waiting" || status === "pending") return "QUEUED" as const;
  if (status === "in_progress") return "IN_PROGRESS" as const;
  return conclusion === "success" ? ("SUCCESS" as const) : conclusion === "failure" || conclusion === "timed_out" ? ("FAILURE" as const) : conclusion === "cancelled" ? ("CANCELLED" as const) : ("OTHER" as const);
};

export async function importGithub(opts: { env?: Env; fetchImpl?: typeof fetch } = {}): Promise<{ runs: number; prs: number } | null> {
  const env = opts.env ?? process.env;
  if (!githubConfigured(env)) return null;
  const headers = { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "aarogya-console" };
  const base = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}`;
  try {
    const runsRes = await outboundFetch("GITHUB", `${base}/actions/runs?per_page=50`, { headers }, { fetchImpl: opts.fetchImpl });
    const prsRes = await outboundFetch("GITHUB", `${base}/pulls?state=open&per_page=50`, { headers }, { fetchImpl: opts.fetchImpl });
    if (!runsRes.ok || !prsRes.ok) { logError("console.githubImport", Object.assign(new Error("http"), { code: `HTTP_${runsRes.ok ? prsRes.status : runsRes.status}` })); return { runs: 0, prs: 0 }; }
    const runs = ((await runsRes.json()) as { workflow_runs?: { id: number; name?: string; head_branch?: string; head_sha?: string; status: string | null; conclusion: string | null; run_started_at?: string; created_at: string; updated_at?: string; html_url?: string }[] }).workflow_runs ?? [];
    for (const r of runs) {
      const started = new Date(r.run_started_at ?? r.created_at);
      const data = { source: "GITHUB", name: String(r.name ?? "workflow").slice(0, 120), branch: r.head_branch?.slice(0, 200) ?? null, commitSha: r.head_sha?.slice(0, 40) ?? null, status: RUN_STATUS(r.status, r.conclusion), startedAt: started, durationMs: r.updated_at && r.status === "completed" ? Math.max(0, new Date(r.updated_at).getTime() - started.getTime()) : null, url: r.html_url?.startsWith("https://github.com/") ? r.html_url : null };
      await prisma.engineeringRun.upsert({ where: { id: `gh-${r.id}` }, create: { id: `gh-${r.id}`, ...data }, update: data });
    }
    const prs = (await prsRes.json()) as { number: number; title: string; head?: { ref?: string }; draft?: boolean; created_at: string; updated_at: string; html_url: string }[];
    await prisma.engineeringPr.deleteMany({ where: { number: { notIn: prs.map((p) => p.number) } } });
    for (const p of prs) {
      const data = { title: p.title.slice(0, 200), branch: String(p.head?.ref ?? "").slice(0, 200), draft: !!p.draft, createdAt: new Date(p.created_at), updatedAt: new Date(p.updated_at), url: p.html_url.startsWith("https://github.com/") ? p.html_url : "" };
      await prisma.engineeringPr.upsert({ where: { number: p.number }, create: { number: p.number, ...data }, update: { ...data, importedAt: new Date() } });
    }
    return { runs: runs.length, prs: prs.length };
  } catch (err) { logError("console.githubImport", err); return { runs: 0, prs: 0 }; }
}

/** One verify:all run's results (from its report.md table): idempotent by run id. */
export interface VerifyRun { runId: string; at: string; commitSha?: string | null; branch?: string | null; tests?: number | null; gates: { gate: string; status: "PASS" | "FAIL" | "SKIP"; durationMs?: number | null }[] }
export function parseVerifyReport(runId: string, md: string): VerifyRun | null {
  const date = md.match(/- Date: (\S+)/)?.[1];
  const gates = [...md.matchAll(/^\|\s*\d+\s*\|\s*(verify-[\w-]+)\s*\|\s*\**(PASS|FAIL|SKIP|TIMEOUT)\**\s*\|\s*([\d.]+)(ms|s|m)?/gm)].map((m) => ({
    gate: m[1], status: (m[2] === "TIMEOUT" ? "FAIL" : m[2]) as "PASS" | "FAIL" | "SKIP",
    durationMs: m[4] === "m" ? Math.round(Number(m[3]) * 60_000) : m[4] === "ms" ? Math.round(Number(m[3])) : Math.round(Number(m[3]) * 1000),
  }));
  if (!date || !gates.length) return null;
  return { runId, at: date, commitSha: md.match(/- Commit: ([0-9a-f]{7,40})/)?.[1] ?? null, gates };
}

export async function importVerifyRun(v: VerifyRun) {
  const id = `verify-${v.runId}`.slice(0, 120);
  const at = new Date(v.at);
  if (!Number.isFinite(at.getTime()) || !Array.isArray(v.gates) || v.gates.length > 1000) throw new Error("bad run");
  const failed = v.gates.some((g) => g.status === "FAIL");
  const data = { source: "VERIFY", name: "verify:all", branch: v.branch?.slice(0, 200) ?? null, commitSha: v.commitSha?.slice(0, 40) ?? null, status: failed ? ("FAILURE" as const) : ("SUCCESS" as const), startedAt: at, durationMs: v.gates.reduce((a, g) => a + (g.durationMs ?? 0), 0), tests: v.tests ?? null };
  await prisma.engineeringRun.upsert({ where: { id }, create: { id, ...data }, update: data });
  for (const g of v.gates) {
    if (!/^verify-[\w-]{1,100}$/.test(g.gate) || !["PASS", "FAIL", "SKIP"].includes(g.status)) continue;
    await prisma.engineeringGateResult.upsert({ where: { runId_gate: { runId: id, gate: g.gate } }, create: { runId: id, gate: g.gate, status: g.status, durationMs: g.durationMs ?? null, commitSha: data.commitSha, at }, update: { status: g.status, durationMs: g.durationMs ?? null } });
  }
  return { id, gates: v.gates.length };
}

/** CI's import token, compared in constant time; unset means the import route is off. */
export function ciTokenOk(header: string | null, env: Env = process.env): boolean {
  const want = env.CI_IMPORT_TOKEN;
  if (!want || want.length < 24 || !header?.startsWith("Bearer ")) return false;
  const got = Buffer.from(header.slice(7)), exp = Buffer.from(want);
  return got.length === exp.length && timingSafeEqual(got, exp);
}

/** The engineering screen. */
export async function engineeringData(days = 30) {
  const since = new Date(Date.now() - days * 86_400_000);
  const [runs, gates, prs, deploys] = await Promise.all([
    prisma.engineeringRun.findMany({ where: { startedAt: { gte: since } }, orderBy: { startedAt: "desc" }, take: 300 }),
    prisma.engineeringGateResult.findMany({ where: { at: { gte: since } }, select: { gate: true, status: true, durationMs: true, commitSha: true, at: true } }),
    prisma.engineeringPr.findMany({ orderBy: { updatedAt: "desc" } }),
    prisma.vercelDeployment.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 50 }),
  ]);
  const byGate = new Map<string, { pass: number; fail: number; ms: number[]; commits: Map<string, Set<string>> }>();
  for (const g of gates) {
    const x = byGate.get(g.gate) ?? { pass: 0, fail: 0, ms: [] as number[], commits: new Map<string, Set<string>>() };
    if (g.status === "PASS") x.pass += 1; else if (g.status === "FAIL") x.fail += 1;
    if (g.durationMs) x.ms.push(g.durationMs);
    if (g.commitSha) { const s = x.commits.get(g.commitSha) ?? new Set(); s.add(g.status); x.commits.set(g.commitSha, s); }
    byGate.set(g.gate, x);
  }
  const gateRows = [...byGate].map(([gate, x]) => ({ gate, runs: x.pass + x.fail, passRate: x.pass + x.fail ? Math.round((x.pass / (x.pass + x.fail)) * 1000) / 10 : null, failures: x.fail,
    flaky: [...x.commits.values()].some((s) => s.has("PASS") && s.has("FAIL")), medianMs: x.ms.length ? x.ms.sort((a, b) => a - b)[Math.floor(x.ms.length / 2)] : null })).sort((a, b) => (a.passRate ?? 101) - (b.passRate ?? 101));
  const ci = runs.filter((r) => r.source === "GITHUB"), verify = runs.filter((r) => r.source === "VERIFY");
  const perDay = new Map<string, { runs: number; failed: number; ms: number[] }>();
  for (const r of runs) { const d = r.startedAt.toISOString().slice(0, 10); const x = perDay.get(d) ?? { runs: 0, failed: 0, ms: [] }; x.runs += 1; if (r.status === "FAILURE") x.failed += 1; if (r.durationMs) x.ms.push(r.durationMs); perDay.set(d, x); }
  return {
    github: githubConfigured(), ci, verify, gateRows, prs, deploys,
    passRate: runs.length ? Math.round((runs.filter((r) => r.status === "SUCCESS").length / runs.filter((r) => r.status === "SUCCESS" || r.status === "FAILURE").length || 0) * 1000) / 10 : null,
    flakyGates: gateRows.filter((g) => g.flaky).length,
    testCount: verify.find((r) => r.tests)?.tests ?? null, gateCount: byGate.size,
    perDay: [...perDay].sort().map(([t, x]) => ({ t, runs: x.runs, failed: x.failed, minutes: x.ms.length ? Math.round(x.ms.sort((a, b) => a - b)[Math.floor(x.ms.length / 2)] / 60_000) : null })),
  };
}
