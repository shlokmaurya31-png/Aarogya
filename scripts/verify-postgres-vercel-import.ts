/**
 * Console 3 (docs/PLATFORM_CONSOLE_DESIGN.md §14 i, RUNBOOK §9) — the Vercel import, against a mocked API.
 *
 *   V1  with a token and project set, an import stores the deploys (uid, state, target, url, commit) and the hour's
 *       errors and p95 latency
 *   V2  importing again changes nothing (idempotent): the same deploys, the same hourly figures
 *   V3  the token is never stored or logged: it's in no table row, no failed import's logged error, no console page
 *   V4  with no token, nothing is imported and the screen says "pending: no Vercel token"
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { importVercel, vercelConfigured } from "../src/lib/platform/vercel";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const TOKEN = ["vercel", "gate", "NOT-A-REAL-KEY", tag].join("-");
const PW = "copper meadow signal lantern";

async function main() {
  const env = { VERCEL_TOKEN: TOKEN, VERCEL_PROJECT_ID: `prj_gate_${tag}`, VERCEL_TEAM_ID: "team_gate" };
  const seenAuth: string[] = [];
  const mock = (async (url: string | URL | Request, init?: RequestInit) => {
    seenAuth.push(String((init?.headers as Record<string, string>)?.authorization ?? ""));
    const u = String(url);
    if (u.includes("/v6/deployments")) return new Response(JSON.stringify({ deployments: [
      { uid: `dpl_a_${tag}`, createdAt: Date.now() - 3_600_000, state: "READY", target: "production", url: `aarogya-a-${tag}.vercel.app`, meta: { githubCommitSha: "abc1234def" } },
      { uid: `dpl_b_${tag}`, createdAt: Date.now() - 7_200_000, readyState: "ERROR", target: null, url: `aarogya-b-${tag}.vercel.app` },
    ] }), { status: 200 });
    return new Response(JSON.stringify({ errors: 7, p95Ms: 412 }), { status: 200 });
  }) as typeof fetch;
  const failing = (async () => new Response(JSON.stringify({ error: { message: `bad token ${TOKEN}` } }), { status: 403 })) as typeof fetch;
  const now = new Date();

  // ── V1 ──
  const r1 = await importVercel({ env, fetchImpl: mock, now });
  const deploys = await prisma.vercelDeployment.findMany({ where: { uid: { in: [`dpl_a_${tag}`, `dpl_b_${tag}`] } }, orderBy: { uid: "asc" } });
  const hour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000);
  const figures = await prisma.platformMetricHourly.findMany({ where: { metric: { in: ["vercel.errors", "vercel.p95"] }, hour }, select: { metric: true, value: true } });
  report("V1: an import stores the deploys and the hour's errors and p95 latency",
    r1?.deploys === 2 && r1.trends && deploys.length === 2 && deploys[0].state === "READY" && deploys[0].commitSha === "abc1234def" && deploys[1].state === "ERROR" && figures.find((f) => f.metric === "vercel.errors")?.value === BigInt(7) && figures.find((f) => f.metric === "vercel.p95")?.value === BigInt(412) && seenAuth.every((a) => a === `Bearer ${TOKEN}`),
    `deploys ${deploys.length}, figures ${figures.map((f) => `${f.metric}=${f.value}`).join(" ")}`);

  // ── V2 ──
  const snap = async () => JSON.stringify([await prisma.vercelDeployment.findMany({ where: { uid: { in: [`dpl_a_${tag}`, `dpl_b_${tag}`] } }, select: { uid: true, state: true, target: true, url: true, commitSha: true }, orderBy: { uid: "asc" } }), await prisma.platformMetricHourly.findMany({ where: { metric: { in: ["vercel.errors", "vercel.p95"] }, hour }, select: { metric: true, value: true }, orderBy: { metric: "asc" } })], (_k, v) => (typeof v === "bigint" ? Number(v) : v));
  const before = await snap();
  await importVercel({ env, fetchImpl: mock, now });
  report("V2: importing again changes nothing", before === (await snap()), "identical");

  // ── V3 ──
  const logged: string[] = [];
  const orig = console.error;
  console.error = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); };
  await importVercel({ env, fetchImpl: failing, now });
  console.error = orig;
  const tables = await prisma.$queryRaw<{ t: string }[]>`SELECT row_to_json(d)::text t FROM "VercelDeployment" d UNION ALL SELECT row_to_json(m)::text FROM "PlatformMetricHourly" m WHERE metric LIKE 'vercel.%'`;
  report("V3: the token is in no table row and no logged error (a failed import logs by kind only)",
    !tables.some((x) => x.t.includes(TOKEN)) && !logged.some((l) => l.includes(TOKEN)), `rows ${tables.length}, logged lines ${logged.length}`);

  // ── V4 ── a server with no token: nothing imported, the screen says pending, and no page carries the token.
  const none = await importVercel({ env: {} });
  const u = await prisma.user.create({ data: { email: `vercel-viewer-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: "Vercel gate" } });
  const bb = await beginTotpEnrolment(u.id); const secret = base32Decode(bb.secret);
  await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
  await prisma.platformMember.create({ data: { userId: u.id, role: "PLATFORM_VIEWER" } });
  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", EMAIL_PROVIDER: "", VERCEL_TOKEN: "", VERCEL_PROJECT_ID: "" });
  try {
    const l = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.247.0.1" }, body: JSON.stringify({ email: u.email, password: PW }) });
    let cookie = l.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
    const m = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": "10.247.0.2" }, body: JSON.stringify({ code: hotp(secret, stepAt(Date.now())) }) });
    cookie = m.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    const page = await (await fetch(`${base}/console/infra`, { headers: { cookie } })).text();
    report("V4: with no token nothing is imported and the screen says \"pending: no Vercel token\"; no page carries the token",
      none === null && !vercelConfigured({}) && /data-testid="vercel-pending"/.test(page) && page.includes("pending: no Vercel token") && !page.includes(TOKEN), `import ${JSON.stringify(none)}`);
  } finally { child.kill(); }
  await prisma.platformMember.updateMany({ where: { userId: u.id }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
