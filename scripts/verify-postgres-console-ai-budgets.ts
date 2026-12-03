/**
 * Console 3 (docs/PLATFORM_CONSOLE_DESIGN.md §9, §14 g) — AI budgets and provider health on the console, from the
 * accounting rows (aggregates only).
 *
 *   B1  a facility's token use for the day, against its daily budget, on the AI page and its hospital's page
 *       (10 calls of 1,250 tokens: 12,500 of the default 5,000,000, 0.3%)
 *   B2  provider health per provider: 8 requests, 25% errors, the average latency and the last successful call; a
 *       provider with 2 requests shows <5 with no rate or latency; Tier 0 answers (no model) aren't counted
 *   B3  while the mock providers are active (no real key) the screen says "pending"
 *   B4  the AI export carries the budgets and providers, suppressed (no count 1-4); the rollup rows hold no person,
 *       user or account id (only declared dimensions)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { rollupDay } from "../src/lib/platform/metrics/rollup";
import { DIMENSIONS } from "../src/lib/platform/metrics/definitions";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "copper meadow signal lantern";
const BIG = `gate-prov-${tag}`, SMALL = `gate-small-${tag}`;

async function main() {
  const org = await prisma.organization.create({ data: { name: `AI budget gate network ${tag}` } });
  const fac = await prisma.facility.create({ data: { name: `AI budget gate hospital ${tag}`, organizationId: org.id, dataClassification: "SYNTHETIC" } });
  const staff = await prisma.user.create({ data: { email: `cab-doc-${tag}@verify.aarogya`, passwordHash: "x", role: "DOCTOR", displayName: "AI budget gate doctor" } });
  const now = Date.now();
  const row = (provider: string, outcome: "ANSWERED" | "ERROR", latencyMs: number, at: number, tier = 2) => prisma.aiInteraction.create({ data: {
    id: randomUUID(), organizationId: org.id, facilityId: fac.id, userId: staff.id, role: "DOCTOR", mode: "CHART_QA", language: "en", model: provider, embeddingModel: "mock-hash-1024", embeddingVersion: 1,
    outcome, retrievedChunkIds: [], citedChunkIds: [], latencyMs, metadataExpiresAt: new Date(now + 365 * 86_400_000), createdAt: new Date(at), tier, provider, inputTokens: 1000, outputTokens: 250 } });
  // 8 calls to BIG (6 answered at 400 ms, 2 errors at 1000 ms: average 550 ms, 25% errors); 2 to SMALL; and 2 Tier 0
  // answers under BIG's name that must not count (Tier 0 calls no model).
  const t = now - 60_000;
  for (let i = 0; i < 6; i++) await row(BIG, "ANSWERED", 400, t - i * 1000);
  for (let i = 0; i < 2; i++) await row(BIG, "ERROR", 1000, t - 10_000 - i * 1000);
  for (let i = 0; i < 2; i++) await row(SMALL, "ANSWERED", 300, t - 20_000 - i * 1000);
  for (let i = 0; i < 2; i++) await prisma.aiInteraction.create({ data: { id: randomUUID(), organizationId: org.id, facilityId: fac.id, userId: staff.id, role: "DOCTOR", mode: "CHART_QA", language: "en", model: "none", embeddingModel: "mock-hash-1024", embeddingVersion: 1, outcome: "ANSWERED", retrievedChunkIds: [], citedChunkIds: [], latencyMs: 5, metadataExpiresAt: new Date(now + 365 * 86_400_000), createdAt: new Date(t - 30_000 - i * 1000), tier: 0, provider: BIG, inputTokens: 0, outputTokens: 0 } });
  await rollupDay(new Date());
  const lastOkAt = new Date(t).toISOString().slice(0, 16);

  const u = await prisma.user.create({ data: { email: `cab-viewer-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: "AI budget gate" } });
  const bb = await beginTotpEnrolment(u.id); const secret = base32Decode(bb.secret);
  await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
  await prisma.platformMember.create({ data: { userId: u.id, role: "PLATFORM_VIEWER" } });
  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", EMAIL_PROVIDER: "", ANTHROPIC_API_KEY: "", AI_PROVIDER: "mock" });
  try {
    const l = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.248.0.1" }, body: JSON.stringify({ email: u.email, password: PW }) });
    let cookie = l.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
    const m = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": "10.248.0.2" }, body: JSON.stringify({ code: hotp(secret, stepAt(Date.now())) }) });
    cookie = m.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    const get = async (p: string) => (await fetch(base + p, { headers: { cookie } })).text();
    const ai = await get("/console/ai?range=today");
    const hosp = await get(`/console/hospitals/${org.id}?range=today`);
    const strip = (h: string) => h.replace(/<!-- -->/g, "");
    const budgetRow = (h: string) => new RegExp(`<td[^>]*>AI budget gate hospital ${tag}</td><td[^>]*>12,500</td><td[^>]*>50,00,000</td><td[^>]*>0.3%</td>`).test(strip(h));

    // ── B1 ──
    report("B1: the facility's token use against its daily budget, on the AI page and its hospital's page (12,500 of 5,000,000: 0.3%)", budgetRow(ai) && budgetRow(hosp), `AI page ${budgetRow(ai)}, hospital page ${budgetRow(hosp)}`);

    // ── B2 ──
    // Only the provider health table (the usage table above it also lists models by name).
    const healthTable = strip(ai).slice(strip(ai).indexOf("<caption class=\"sr-only\">Provider health</caption>"));
    const provRow = (p: string) => (healthTable.match(new RegExp(`<tr>(?:(?!</tr>).)*?<td[^>]*>${p}</td>((?:(?!</tr>).)*)</tr>`, "s")) ?? [])[1] ?? "";
    const big = provRow(BIG), small = provRow(SMALL);
    const bigOk = /<td[^>]*>8<\/td>/.test(big) && /25%/.test(big) && /550 ms/.test(big) && big.includes(lastOkAt.slice(0, 10));
    const smallOk = /<td[^>]*>&lt;5<\/td>/.test(small) && !/%|ms/.test(small);
    report("B2: provider health: 8 requests, 25% errors, 550 ms average, the last success; 2 requests show <5 with no rate or latency; Tier 0 isn't counted",
      bigOk && smallOk, `big [${big.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()}], small [${small.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()}]`);

    // ── B3 ──
    report("B3: with the mock providers active, the screen says \"pending\"", /data-testid="provider-pending"[^>]*>pending: the mock providers are active/.test(ai));

    // ── B4 ──
    const csv = await (await fetch(`${base}/api/console/export`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ view: "ai", query: "range=today", reason: "Gate: AI budgets in the export" }) })).text();
    const lines = csv.trim().split("\n");
    const small14 = lines.filter((x) => /^(budgets|providers),/.test(x)).filter((x) => /^[1-4]$/.test(x.split(",")[2] ?? ""));
    const exported = lines.some((x) => x.startsWith(`budgets,AI budget gate hospital ${tag},12500,0.3%`)) && lines.some((x) => x.startsWith(`providers,${BIG},8,25%`)) && lines.some((x) => x.startsWith(`providers,${SMALL},<5,—`)) && lines.some((x) => x.startsWith("providers,pending,"));
    const metricRows = await prisma.platformMetricDaily.findMany({ where: { metric: { in: ["ai.facilityBudget", "ai.personBudget", "ai.provider", "ai.providerLastOk"] } }, select: { dims: true, dimKey: true } });
    const ids = new Set([staff.id, u.id]);
    const leaks = metricRows.filter((x) => Object.keys(x.dims as object).some((k) => !(DIMENSIONS as readonly string[]).includes(k)) || [...ids].some((id) => x.dimKey.includes(id)));
    report("B4: the export carries budgets and providers, suppressed (no count 1-4); rollup rows hold only declared dimensions, no user id",
      exported && small14.length === 0 && leaks.length === 0, `exported ${exported}, small cells ${small14.length}, leaking rows ${leaks.length}`);
  } finally { child.kill(); }
  await prisma.platformMember.updateMany({ where: { userId: u.id }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
