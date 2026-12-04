/**
 * Security wave 1 — rate limits and sign-in lockout hold across server instances (counted in the database).
 *
 *   S1  one address, sign-in attempts split between two separate server processes: the 31st in 15 minutes is refused
 *   S2  one account, 5 wrong passwords split between the two servers: then even the right password is refused for a
 *       while (429 with Retry-After), on either server
 *   S3  the lock grows: a further failure after it ends locks for longer than the first
 *   S4  wrong passwords for 20 different accounts from one address range in 15 minutes raise one password-spray alert
 *   S5  the tick's purge removes expired counters (and keeps live ones)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { createHash } from "node:crypto";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "copper meadow signal lantern";
const oct = 30 + Math.floor(Math.random() * 180);

async function main() {
  const acct = await prisma.user.create({ data: { email: `srl-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "PATIENT", displayName: "Shared limits" } });
  const a = await startServer({ EMAIL_PROVIDER: "" });
  const b = await startServer({ EMAIL_PROVIDER: "" });
  const servers = [a.base, b.base];
  const login = (i: number, email: string, password: string, ip: string) => fetch(`${servers[i % 2]}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ email, password }) });
  try {
    // ── S1 ──
    const s1: number[] = [];
    for (let i = 0; i < 31; i++) s1.push((await login(i, `srl-nobody-${i}-${tag}@verify.aarogya`, "wrong password value", `10.${oct}.1.1`)).status);
    report("S1: the 31st attempt from one address, split over two servers, is refused", s1.slice(0, 30).every((s) => s !== 429) && s1[30] === 429, `first 429 at ${s1.indexOf(429) + 1}`);

    // ── S2 ──
    const s2: number[] = [];
    for (let i = 0; i < 5; i++) s2.push((await login(i, acct.email, "not the password at all", `10.${oct}.2.${i + 1}`)).status);
    const right = await login(5, acct.email, PW, `10.${oct}.2.9`);
    const rightOther = await login(6, acct.email, PW, `10.${oct}.2.10`);
    const retry = Number(right.headers.get("retry-after") ?? "0");
    report("S2: after 5 wrong passwords over two servers, even the right one is refused for a while, on either server",
      s2.every((s) => s === 401) && right.status === 429 && rightOther.status === 429 && retry >= 30, `wrong ${s2.join(",")}; right ${right.status}/${rightOther.status}; retry-after ${retry}s`);

    // ── S3 ──
    const key = createHash("sha256").update(`signin-fail:${acct.email}`).digest("hex");
    const before = await prisma.rateLimitBucket.findUnique({ where: { key } });
    const firstLock = before?.blockedUntil ? before.blockedUntil.getTime() - Date.now() : 0;
    await prisma.rateLimitBucket.update({ where: { key }, data: { blockedUntil: new Date(Date.now() - 1000) } });
    await prisma.rateLimitBucket.deleteMany({ where: { key: createHash("sha256").update(`login:email:${acct.email}`).digest("hex") } });
    await login(7, acct.email, "still not the password", `10.${oct}.3.1`);
    const after = await prisma.rateLimitBucket.findUnique({ where: { key } });
    const secondLock = after?.blockedUntil ? after.blockedUntil.getTime() - Date.now() : 0;
    report("S3: a further failure after the lock ends locks for longer", firstLock > 0 && secondLock > firstLock * 1.5, `first ${Math.round(firstLock / 1000)}s, second ${Math.round(secondLock / 1000)}s`);

    // ── S4 ──
    const t0 = new Date();
    for (let i = 0; i < 20; i++) await login(i, `srl-spray-${i}-${tag}@verify.aarogya`, "Summer2024!!", `10.${oct}.4.${i + 1}`);
    const alerts = await prisma.auditEvent.count({ where: { type: "security.passwordSpray", createdAt: { gte: t0 } } });
    report("S4: wrong passwords for 20 accounts from one address range raise one password-spray alert", alerts === 1, `alerts ${alerts}`);

    // ── S5 ──
    const { purgeRateLimitBuckets } = await import("../src/lib/auth/rateLimit");
    await prisma.rateLimitBucket.create({ data: { key: `expired-${tag}`, windowStart: new Date(Date.now() - 7_200_000), count: 3, expiresAt: new Date(Date.now() - 3_600_000) } });
    await prisma.rateLimitBucket.create({ data: { key: `live-${tag}`, windowStart: new Date(), count: 1, expiresAt: new Date(Date.now() + 3_600_000) } });
    await purgeRateLimitBuckets(new Date());
    const left = await prisma.rateLimitBucket.findMany({ where: { key: { in: [`expired-${tag}`, `live-${tag}`] } }, select: { key: true } });
    report("S5: the purge removes expired counters and keeps live ones", left.length === 1 && left[0].key === `live-${tag}`, left.map((x) => x.key).join(","));
  } finally { a.child.kill(); b.child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
