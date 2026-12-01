/**
 * RAG Phase 7 (app-wide) — rate limits on every AI and sign-in route, per client address and per user, over HTTP on
 * the production build (src/lib/auth/routeLimit.ts; the static check that every such route has one is
 * src/lib/auth/routeLimit.test.ts).
 *
 *   L1  per address: one address over the AI limit (240 a minute) gets 429 with Retry-After, whoever it signs in as
 *   L2  per user: one user spreading requests over many addresses gets 429 after 60 a minute
 *   L3  another address and another user are unaffected (the limit is theirs, not global)
 *   L4  sign-in and account creation: one address over 30 in 15 minutes gets 429 (the admin sign-in, student register)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { loginAs, startServer } from "./lib/appServer";
/** The demo seed's staff password (synthetic data; as the other HTTP gates). */
const STAFF_PASSWORD = "Hospital@123";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const block = (n: number) => `10.${200 + (Date.now() % 50)}.${n >> 8 & 255}.${n & 255}`;

async function main() {
  const { base, child } = await startServer();
  try {
    const cookie = await loginAs(base, "doctor1@amc-demo.aarogya", STAFF_PASSWORD);
    const get = (ip: string, withCookie = true) => fetch(`${base}/api/ai/me`, { headers: { "x-forwarded-for": ip, ...(withCookie ? { cookie } : {}) } });

    // ── L1 ── one address, no session (so only the address counts).
    const ip1 = block(1);
    const statuses: number[] = [];
    for (let i = 0; i < 241; i++) { const r = await get(ip1, false); statuses.push(r.status); await r.arrayBuffer(); }
    const last = await get(ip1, false);
    report("L1: one address over 240 a minute gets 429 with Retry-After", statuses.slice(0, 240).every((s) => s !== 429) && statuses[240] === 429 && !!last.headers.get("retry-after"),
      `first 429 at request ${statuses.indexOf(429) + 1}`);

    // ── L2 ── one user over many addresses.
    const userStatuses: number[] = [];
    for (let i = 0; i < 61; i++) { const r = await get(block(1000 + i)); userStatuses.push(r.status); await r.arrayBuffer(); }
    report("L2: one user over 60 a minute, across addresses, gets 429", userStatuses.slice(0, 60).every((s) => s !== 429) && userStatuses[60] === 429, `first 429 at ${userStatuses.indexOf(429) + 1}`);

    // ── L3 ──
    const other = await fetch(`${base}/api/ai/me`, { headers: { "x-forwarded-for": block(5000) } });
    const nurse = await loginAs(base, "nurse1@amc-demo.aarogya", STAFF_PASSWORD);
    const otherUser = await fetch(`${base}/api/ai/me`, { headers: { "x-forwarded-for": block(5001), cookie: nurse } });
    report("L3: another address and another user are unaffected", other.status !== 429 && otherUser.status !== 429, `${other.status} / ${otherUser.status}`);

    // ── L4 ── sign-in and account creation, per address.
    const ip4 = block(9000);
    const signIn: number[] = [];
    for (let i = 0; i < 31; i++) { const r = await fetch(`${base}/api/admin-auth`, { method: "POST", headers: { "x-forwarded-for": ip4 } }); signIn.push(r.status); await r.arrayBuffer(); }
    const ip5 = block(9001);
    const reg: number[] = [];
    for (let i = 0; i < 31; i++) { const r = await fetch(`${base}/api/student/register`, { method: "POST", headers: { "x-forwarded-for": ip5, "content-type": "application/json" }, body: "{}" }); reg.push(r.status); await r.arrayBuffer(); }
    report("L4: one address over 30 sign-in or registration attempts in 15 minutes gets 429", signIn[30] === 429 && !signIn.slice(0, 30).includes(429) && reg[30] === 429 && !reg.slice(0, 30).includes(429),
      `admin sign-in first 429 at ${signIn.indexOf(429) + 1}; register at ${reg.indexOf(429) + 1}`);
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
