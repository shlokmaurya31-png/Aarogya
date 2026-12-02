/**
 * Decision 3a — demo accounts stay local.
 *
 *   D1  the seed refuses unless DATABASE_URL and DIRECT_URL both point at this machine (each one remote: refused,
 *       before any connection); staging:seed refuses outright
 *   D2  a local seed made the demo accounts and the demo console owner (this run's verify database)
 *   D3  the console shows the red "demo account present" alert while any demo account exists (the count only, no
 *       address), and the check finds none once they're gone (inside a rolled-back transaction)
 *   D4  staging's preflight: a platform account created outside platform:bootstrap-owner is flagged; one the CLI
 *       created is not; staging:check runs the preflight
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { demoAccounts, platformAccountsNotFromCli } from "../src/lib/platform/demoGuard";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "lantern cobalt meadow thistle";
const tsx = (args: string[], env: Record<string, string | undefined>, input?: string) =>
  spawnSync("npx", ["tsx", ...args], { input, encoding: "utf8", env: { ...process.env, ...env }, timeout: 120_000 });

async function main() {
  const local = process.env.DATABASE_URL!;
  // A host under .invalid (RFC 2606: can never resolve), no credentials: the guard reads only the host.
  const remote = "postgresql://db.staging-not-real.invalid:5432/postgres";
  const usersBefore = await prisma.user.count();

  // ── D1 ──
  const r1 = tsx(["prisma/seed.ts"], { DATABASE_URL: remote, DIRECT_URL: local });
  const r2 = tsx(["prisma/seed.ts"], { DATABASE_URL: local, DIRECT_URL: remote });
  const st = tsx(["scripts/staging.ts", "seed"], { STAGING_CONFIRM: "yes" });
  const refused = (r: ReturnType<typeof tsx>) => r.status !== 0 && /Refusing to seed/.test(r.stderr);
  const unchanged = (await prisma.user.count()) === usersBefore;
  report("D1: the seed refuses unless both database URLs are local (nothing written); staging:seed refuses outright",
    refused(r1) && refused(r2) && unchanged && st.status !== 0 && /staging:seed is refused/.test(st.stderr + st.stdout),
    `remote app URL ${r1.status}, remote direct URL ${r2.status}, staging:seed ${st.status}, users unchanged ${unchanged}`);

  // ── D2 ──
  const demoAdmin = await prisma.user.findUnique({ where: { email: "admin@demo.aarogya" }, select: { id: true, platformMember: { select: { role: true } } } });
  const demo = await demoAccounts(prisma);
  report("D2: a local seed made the demo accounts and the demo console owner", demo.count > 0 && demoAdmin?.platformMember?.role === "PLATFORM_OWNER", `${demo.count} demo accounts; demo admin ${demoAdmin?.platformMember?.role ?? "no console role"}`);

  // ── D3 ──
  // Ensure the demo owner is a current member (an earlier gate may have removed every member).
  if (demoAdmin) await prisma.platformMember.update({ where: { userId: demoAdmin.id }, data: { removedAt: null } });
  const owner = await prisma.user.create({ data: { email: `demo-guard-owner-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: "Demo guard owner" } });
  const b = await beginTotpEnrolment(owner.id);
  const secret = base32Decode(b.secret);
  await confirmTotpEnrolment(owner.id, hotp(secret, stepAt(Date.now())));
  await prisma.platformMember.create({ data: { userId: owner.id, role: "PLATFORM_VIEWER" } });
  const { base, child } = await startServer({ ADMIN_HOST: "127.0.0.1", EMAIL_PROVIDER: "" });
  let alertShown = false, noAddress = false, status = 0;
  try {
    const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "10.237.0.1" }, body: JSON.stringify({ email: owner.email, password: PW }) });
    let cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    await prisma.user.update({ where: { id: owner.id }, data: { mfaLastStep: null } });
    const r2 = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": "10.237.0.2" }, body: JSON.stringify({ code: hotp(secret, stepAt(Date.now())) }) });
    cookie = r2.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const page = await fetch(`${base}/console`, { headers: { cookie } });
    status = page.status;
    const html = await page.text();
    alertShown = /data-testid="demo-account-alert"/.test(html) && /Demo account present/.test(html);
    noAddress = !demo.examples.some((e) => html.includes(e));
  } finally { child.kill(); }
  // The check with no demo accounts: rename them inside a transaction that is always rolled back.
  let none = -1;
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`UPDATE "User" SET email = replace(email, 'demo.aarogya', 'rolledback.aarogya') WHERE email ILIKE '%demo.aarogya'`;
    none = (await demoAccounts(tx)).count;
    throw new Error("rollback");
  }).catch((e) => { if ((e as Error).message !== "rollback") throw e; });
  const restored = (await demoAccounts(prisma)).count === demo.count;
  report("D3: the console shows the red demo-account alert (the count, no address); with no demo accounts the check finds none",
    status === 200 && alertShown && noAddress && none === 0 && restored, `console ${status}, alert ${alertShown}, no address ${noAddress}; without demo accounts ${none}; restored ${restored}`);

  // ── D4 ──
  const stray = await prisma.user.create({ data: { email: `stray-admin-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "AAROGYA_ADMIN", displayName: "Stray admin" } });
  const cliEmail = `cli-account-${tag}@verify.aarogya`;
  const cli = tsx(["scripts/platform-bootstrap-owner.ts", "--account-only", "--email", cliEmail, "--name", "CLI account"], {}, `${PW}\n`);
  const flagged = await platformAccountsNotFromCli(prisma);
  const stagingSrc = readFileSync("scripts/staging.ts", "utf8");
  const checkBody = stagingSrc.slice(stagingSrc.indexOf("async function check()"), stagingSrc.indexOf("async function document()"));
  report("D4: staging's preflight flags a platform account made outside platform:bootstrap-owner (and the seeded demo admin), not one the CLI made; staging:check runs it",
    cli.status === 0 && flagged.includes(stray.email) && flagged.includes("admin@demo.aarogya") && !flagged.includes(cliEmail) && /platformAccountsNotFromCli\(/.test(checkBody) && /demoAccounts\(/.test(checkBody),
    `CLI ${cli.status}${cli.status ? ` ${cli.stderr.slice(-160)}` : ""}; flagged stray ${flagged.includes(stray.email)}, demo admin ${flagged.includes("admin@demo.aarogya")}, CLI's ${flagged.includes(cliEmail)}`);

  await prisma.platformMember.updateMany({ where: { userId: owner.id }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
