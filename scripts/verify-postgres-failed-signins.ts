/**
 * RAG Phase 8b, decision 2b — every failed password sign-in is recorded, shown on the console and alerted on.
 *
 *   F1  the main sign-in: an unknown email (no account, the email not kept), a wrong password, a locked account:
 *       each a row with its reason, the account when known, the client address and the user agent; no row holds the
 *       attempted password or any part of it
 *   F2  on the console's host, a console member's wrong password: surface CONSOLE
 *   F3  a ward tablet: a wrong password at the screen-lock unlock: surface WARD, the nurse's account
 *   F4  rate-limited attempts are recorded as RATE_LIMITED
 *   F5  the console's Security screen lists them and raises an alert at 5 per account and 20 per address in 15 minutes;
 *       the page carries no attempted password
 *   F6  rows past 90 days are purged by the tick's sweep; younger ones stay
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { purgeFailedSignIns } from "../src/lib/auth/failedSignIns";
import { GATE_PASSWORD, staffUser } from "./lib/knowledgeGate";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "violet harbour signal meadow";
const WRONG = `Wrong-Pass-${tag}-xyz`;
const UA = `FailedSignInGate/${tag}`;
const block = 20 + Math.floor(Math.random() * 200);
let n = 0;
const ipFor = (i = ++n) => `10.242.${block}.${i % 250}`;

async function main() {
  const user = await prisma.user.create({ data: { email: `fsi-user-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "FRONT_DESK", displayName: "FSI user" } });
  const locked = await prisma.user.create({ data: { email: `fsi-locked-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "FRONT_DESK", displayName: "FSI locked", lockedAt: new Date() } });
  const owner = await prisma.user.create({ data: { email: `fsi-owner-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: "FSI owner" } });
  const ob = await beginTotpEnrolment(owner.id);
  const osecret = base32Decode(ob.secret);
  await confirmTotpEnrolment(owner.id, hotp(osecret, stepAt(Date.now())));
  await prisma.platformMember.create({ data: { userId: owner.id, role: "PLATFORM_VIEWER" } });
  const unknownEmail = `nobody-${tag}@verify.aarogya`;

  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", EMAIL_PROVIDER: "" });
  const app = base.replace("127.0.0.1", "localhost");
  const login = (host: string, email: string, password: string, ip = ipFor()) => fetch(`${host}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip, "user-agent": UA }, body: JSON.stringify({ email, password }) });
  const rows = () => prisma.failedSignIn.findMany({ where: { userAgent: UA }, orderBy: { at: "asc" } });
  try {
    // ── F1 ──
    const ipU = ipFor(), ipW = ipFor(), ipL = ipFor();
    const r1 = await login(app, unknownEmail, WRONG, ipU), r2 = await login(app, user.email, WRONG, ipW), r3 = await login(app, locked.email, PW, ipL);
    const f1 = await rows();
    const find = (ip: string) => f1.find((r) => r.ip === ip);
    const dump = JSON.stringify(f1);
    const noSecret = !dump.includes(WRONG) && !dump.includes(WRONG.slice(0, 10)) && !dump.includes(unknownEmail) && !dump.includes(PW);
    report("F1: unknown account, wrong password, locked account: one row each with reason, account when known, address, user agent; never the attempted password or an unmatched email",
      r1.status === 401 && r2.status === 401 && r3.status === 423
      && find(ipU)?.reason === "UNKNOWN_ACCOUNT" && find(ipU)?.userId === null && find(ipU)?.surface === "APP"
      && find(ipW)?.reason === "WRONG_PASSWORD" && find(ipW)?.userId === user.id && find(ipW)?.userAgent === UA
      && find(ipL)?.reason === "ACCOUNT_LOCKED" && find(ipL)?.userId === locked.id && noSecret,
      `${f1.map((r) => `${r.surface}/${r.reason}/${r.userId ? "account" : "none"}`).join(", ")}; nothing secret ${noSecret}`);

    // ── F2 ──
    const ipC = ipFor();
    await login(base, owner.email, WRONG, ipC);
    const c = (await rows()).find((r) => r.ip === ipC);
    report("F2: a console member's wrong password on the console host: surface CONSOLE", c?.surface === "CONSOLE" && c.reason === "WRONG_PASSWORD" && c.userId === owner.id, `${c?.surface}/${c?.reason}`);

    // ── F3 ── a ward tablet's screen-lock unlock.
    const PUNE = "fac-amc-pune";
    const ward = await prisma.ward.findFirstOrThrow({ where: { facilityId: PUNE }, select: { id: true } });
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@amc-demo.aarogya" }, select: { id: true } });
    const device = await prisma.wardDevice.create({ data: { facilityId: PUNE, wardId: ward.id, label: `FSI tablet ${tag}`, registeredByUserId: admin.id } });
    const nurse = await staffUser(`fsi-nurse-${tag}@verify.aarogya`, "NURSE", PUNE);
    const ipN = ipFor();
    const nl = await login(app, nurse.email, GATE_PASSWORD, ipN);
    const cookie = nl.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    const post = (p: string, body: unknown) => fetch(app + p, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": ipN, "user-agent": UA }, body: JSON.stringify(body) });
    await post("/api/hospital/offline/device-session", { deviceId: device.id });
    await prisma.userSession.updateMany({ where: { userId: nurse.userId, revokedAt: null }, data: { lastSeenAt: new Date(Date.now() - 6 * 60_000) } });
    const unlock = await post("/api/hospital/offline/unlock", { password: WRONG });
    const w = (await rows()).find((r) => r.surface === "WARD");
    report("F3: a ward tablet's wrong password at the unlock: surface WARD, the nurse's account", unlock.status === 403 && w?.reason === "WRONG_PASSWORD" && w.userId === nurse.userId, `unlock ${unlock.status}; ${w?.surface}/${w?.reason}`);

    // ── F4 ── the per-email limit (5 in 15 minutes), from one address.
    const ipR = ipFor();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await login(app, user.email, WRONG, ipR)).status);
    const rl = (await rows()).filter((r) => r.ip === ipR);
    report("F4: rate-limited attempts are recorded as RATE_LIMITED (with the account)", statuses.includes(429) && rl.some((r) => r.reason === "RATE_LIMITED" && r.userId === user.id), `${statuses.join(",")}; ${rl.map((r) => r.reason).join(",")}`);

    // ── F5 ── the console: the account is over its line (F1 + F4); an address over its line.
    const hot = ipFor();
    await prisma.failedSignIn.createMany({ data: Array.from({ length: 20 }, () => ({ surface: "APP", reason: "UNKNOWN_ACCOUNT", ip: hot, userAgent: UA })) });
    const s = await login(base, owner.email, PW, ipFor());
    let ck = s.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    await prisma.user.update({ where: { id: owner.id }, data: { mfaLastStep: null } });
    const s2 = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie: ck, "x-forwarded-for": ipFor() }, body: JSON.stringify({ code: hotp(osecret, stepAt(Date.now())) }) });
    ck = s2.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    const page = await fetch(`${base}/console/security`, { headers: { cookie: ck } });
    const html = await page.text();
    const alerted = /data-testid="failed-signin-alert"/.test(html) && html.includes(user.email) && html.includes(hot);
    report("F5: the console's Security screen lists failed sign-ins and alerts at 5 per account and 20 per address in 15 minutes; no attempted password on it",
      page.status === 200 && alerted && !html.includes(WRONG) && !html.includes(unknownEmail), `page ${page.status}, alert ${alerted}, password shown ${html.includes(WRONG)}`);

    // ── F6 ──
    const old = await prisma.failedSignIn.create({ data: { surface: "APP", reason: "WRONG_PASSWORD", ip: ipFor(), userAgent: UA, at: new Date(Date.now() - 91 * 86_400_000) } });
    const young = await prisma.failedSignIn.create({ data: { surface: "APP", reason: "WRONG_PASSWORD", ip: ipFor(), userAgent: UA, at: new Date(Date.now() - 89 * 86_400_000) } });
    await purgeFailedSignIns();
    const left = await prisma.failedSignIn.findMany({ where: { id: { in: [old.id, young.id] } }, select: { id: true } });
    report("F6: rows past 90 days are purged; younger ones stay", left.length === 1 && left[0].id === young.id, `left ${left.length}`);
  } finally { child.kill(); }
  await prisma.platformMember.updateMany({ where: { userId: owner.id }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
