/**
 * RAG Phase 7 (app-wide) — rate limits on every AI and sign-in route, per client address and per user, over HTTP on
 * the production build (src/lib/auth/routeLimit.ts; the static check that every such route has one is
 * src/lib/auth/routeLimit.test.ts).
 *
 *   L1  per address: one address over the AI limit (240 a minute) gets 429 with Retry-After, whoever it signs in as
 *   L2  per user: one user spreading requests over many addresses gets 429 after 60 a minute
 *   L3  another address and another user are unaffected (the limit is theirs, not global)
 *   L4  sign-in and account creation: one address over 30 in 15 minutes gets 429 (the admin sign-in, student register)
 *   L5  the limiter's clock was held still for the run (scripts/lib/testClock.ts), so it can't cross a window
 *
 * The scenario is scripts/lib/routeLimitScenario.ts; its test runs it at 59 seconds past and across the boundary.
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { bucketKey, resetRateLimit } from "../src/lib/auth/rateLimit";
import { loginAs, startServer } from "./lib/appServer";
import { routeLimitScenario } from "./lib/routeLimitScenario";
import { frozenRateLimitClock, RATE_LIMIT_CLOCK_ENV } from "./lib/testClock";
/** The demo seed's staff password (synthetic data; as the other HTTP gates). */
const STAFF_PASSWORD = "Hospital@123";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const OCTET = 200 + Math.floor(Math.random() * 50);
const block = (n: number) => `10.${OCTET}.${n >> 8 & 255}.${n & 255}`;

async function main() {
  const clock = frozenRateLimitClock();
  const { base, child } = await startServer(clock);
  try {
    const doctor = await prisma.user.findUniqueOrThrow({ where: { email: "doctor1@amc-demo.aarogya" }, select: { id: true } });
    await resetRateLimit(`route:ai.me:user:${doctor.id}`); // a rerun within the same minute counts from nothing
    const cookies = { user: await loginAs(base, "doctor1@amc-demo.aarogya", STAFF_PASSWORD), other: await loginAs(base, "nurse1@amc-demo.aarogya", STAFF_PASSWORD) };
    const post = async (path: string, ip: string, body?: string) => {
      const r = await fetch(base + path, { method: "POST", headers: { "x-forwarded-for": ip, ...(body ? { "content-type": "application/json" } : {}) }, body });
      await r.arrayBuffer();
      return r.status;
    };
    await routeLimitScenario({
      aiMe: async (ip, as) => {
        const r = await fetch(`${base}/api/ai/me`, { headers: { "x-forwarded-for": ip, ...(as ? { cookie: cookies[as] } : {}) } });
        await r.arrayBuffer();
        return { status: r.status, retryAfter: r.headers.get("retry-after") };
      },
      adminSignIn: (ip) => post("/api/admin-auth", ip),
      register: (ip) => post("/api/student/register", ip, "{}"),
    }, block, report);

    // ── L5 ── the server really counted in the held window: without this, a run would again depend on the real minute.
    const row = await prisma.rateLimitBucket.findUnique({ where: { key: bucketKey(`route:ai.me:ip:${block(1)}`) }, select: { windowStart: true, count: true } });
    const held = Math.floor(Number(clock[RATE_LIMIT_CLOCK_ENV]) / 60_000) * 60_000;
    report("L5: every request was counted in one held window, whatever the real clock did", row?.windowStart.getTime() === held && row.count === 242, `${row?.windowStart.toISOString()} × ${row?.count}`);
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
