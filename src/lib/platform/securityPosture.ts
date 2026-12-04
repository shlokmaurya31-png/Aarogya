import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/db";
import { breakdown, type Range } from "./metrics/query";
import { passkeyCoverage } from "./passkeys";

/**
 * Command centre §18.5: security posture. Counts and states only; no address, account or credential leaves here.
 *   - authenticator coverage by role (security.mfaCoverage, suppressed) and passkey coverage of console members
 *   - live sessions by role; rate-limit refusals by key prefix (last 7 days); access requests and break-glass
 *   - ASVS (docs/SECURITY_CHECKLIST.md: the summary and every fail with its owner and date)
 *   - npm audit waivers with their review dates; the ZAP triage (security/zap-triage.json); CI's latest run
 *   - key versions in use (authenticators per MFA key version, and the oldest enrolment on each); other keys set or not
 */
const read = (...p: string[]) => { const f = path.join(process.cwd(), ...p); return existsSync(f) ? readFileSync(f, "utf8") : null; };

export function asvs() {
  const md = read("docs", "SECURITY_CHECKLIST.md");
  if (!md) return null;
  const count = (s: string) => Number(md.match(new RegExp(`^\\| ${s} \\| (\\d+) \\|`, "m"))?.[1] ?? 0);
  const fails = [...md.matchAll(/^\| (V[\d.–-]+) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)].filter((m) => !/Requirement|Gap/.test(m[2])).slice(0, 20)
    .map((m) => ({ id: m[1], gap: m[2].replace(/`/g, "").trim(), owner: m[3].trim(), by: m[4].trim().slice(0, 10) }));
  return { pass: count("Pass"), fail: count("Fail"), na: count("N/A"), fails };
}

export function waivers(now = new Date()) {
  const j = read("security", "audit-waivers.json");
  if (!j) return [];
  return ((JSON.parse(j).waivers ?? []) as { package: string; severity?: string; owner?: string; reviewBy: string; advisories?: string[] }[]).map((w) => ({
    package: w.package, severity: w.severity ?? "", owner: w.owner ?? "", reviewBy: w.reviewBy, advisories: (w.advisories ?? []).length,
    daysLeft: Math.round((new Date(`${w.reviewBy}T00:00:00Z`).getTime() - now.getTime()) / 86_400_000),
  }));
}

export function zap() {
  const j = read("security", "zap-triage.json");
  if (!j) return null;
  const alerts = Object.values((JSON.parse(j).alerts ?? {}) as Record<string, { name: string; decision: string }>);
  const by = new Map<string, number>();
  for (const a of alerts) by.set(a.decision, (by.get(a.decision) ?? 0) + 1);
  return { alerts: alerts.length, byDecision: [...by].map(([decision, n]) => ({ decision, n })) };
}

export async function keyVersions(env: Record<string, string | undefined> = process.env) {
  const last = await prisma.platformMetricDaily.findFirst({ where: { metric: "security.mfaKeyVersions" }, orderBy: { day: "desc" }, select: { day: true } });
  const rows = last ? await prisma.platformMetricDaily.findMany({ where: { metric: "security.mfaKeyVersions", day: last.day }, select: { dims: true, value: true, sum: true } }) : [];
  const current = env.MFA_ENCRYPTION_KEY_VERSION ?? "1";
  return {
    current: `v${current}`,
    versions: rows.map((r) => ({ version: (r.dims as Record<string, string>).kind, authenticators: Number(r.value), inUseSince: r.sum ? new Date(Number(r.sum) * 1000).toISOString().slice(0, 10) : null })),
    keysSet: Object.keys(env).filter((k) => /^MFA_ENCRYPTION_KEY_\d+$/.test(k)).sort(),
    others: ["AUTH_SECRET", "CRON_SECRET", "INSURANCE_CARD_KEY_1", "AI_TEXT_KEY_1"].map((k) => ({ name: k, set: !!env[k] })),
  };
}

export async function rateLimitHits(days = 7) {
  const rows = await prisma.rateLimitHit.findMany({ where: { hour: { gte: new Date(Date.now() - days * 86_400_000) } }, select: { prefix: true, hour: true, hits: true } });
  const by = new Map<string, number>(), perDay = new Map<string, number>();
  for (const r of rows) { by.set(r.prefix, (by.get(r.prefix) ?? 0) + r.hits); const d = r.hour.toISOString().slice(0, 10); perDay.set(d, (perDay.get(d) ?? 0) + r.hits); }
  return { byPrefix: [...by].sort((a, b) => b[1] - a[1]).map(([prefix, hits]) => ({ prefix, hits })), perDay: [...perDay].sort().map(([t, value]) => ({ t, value })) };
}

export async function securityPosture(r: Range) {
  const [mfaOn, mfaOff, sessions, access, breakGlass, failed, keys, passkeys, hits, ciRun] = await Promise.all([
    breakdown("security.mfaCoverage", "role", r, {}, { status: "on" }), breakdown("security.mfaCoverage", "role", r, {}, { status: "off" }),
    breakdown("security.sessions", "role", r), breakdown("security.accessRequests", "status", r), breakdown("security.breakGlass", "status", r),
    breakdown("signins.failed", "surface", r), keyVersions(), passkeyCoverage(), rateLimitHits(),
    prisma.engineeringRun.findFirst({ where: { source: "GITHUB" }, orderBy: { startedAt: "desc" }, select: { name: true, status: true, startedAt: true, url: true } }),
  ]);
  return { mfaOn, mfaOff, sessions, access, breakGlass, failed, keys, passkeys, hits, asvs: asvs(), waivers: waivers(), zap: zap(), ciRun };
}
