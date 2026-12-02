/**
 * Decision 2b — step-up with the authenticator: dangerous actions (every dangerous console action, and changing one's
 * own sign-in details) need a fresh authenticator code, not just a recent sign-in. Real TOTP verification against
 * test secrets; no stub reports success.
 *
 *   S1  the step-up provider is the authenticator: an account with none is NOT_CONFIGURED; plausible codes, a code
 *       from another account's secret, and a non-code never verify
 *   S2  a current code from the account's own secret is VERIFIED, once: the same code again is FAILED (a replay)
 *   S3  a dangerous console action: no code, a wrong code or a replayed code is refused (REAUTH); a fresh one passes
 *   S4  changing one's password over HTTP, with an authenticator on: no code and a wrong code are refused (403); a
 *       fresh code changes it. Without an authenticator (an offered role): the current password is enough
 *   S5  removing one's authenticator: the password and a fresh code, both
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { registerAllConsumers } from "../src/lib/runner/consumers";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { getMfaProvider, totpMfaProvider } from "../src/lib/auth/authorize/sessionControl";
import { requestDangerous } from "../src/lib/platform/actions";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "meadow copper signal harbour";
let n = 0;
const xff = () => `10.235.${Math.floor(++n / 250)}.${n % 250}`;

async function account(name: string, role: "AAROGYA_ADMIN" | "DOCTOR" | "NURSE", enrol: boolean) {
  const u = await prisma.user.create({ data: { email: `stepup-${name}-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role, displayName: `Step-up ${name}`, mfaRequiredSince: new Date() } });
  let secret = Buffer.alloc(0) as Buffer;
  if (enrol) {
    const b = await beginTotpEnrolment(u.id);
    secret = base32Decode(b.secret);
    await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
  }
  return { ...u, secret };
}
/** A code for the next unused step (each is accepted once). */
async function nextStepCode(u: { id: string; secret: Buffer }) {
  await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
  return hotp(u.secret, stepAt(Date.now()));
}

async function main() {
  registerAllConsumers();
  process.env.EMAIL_PROVIDER = "outbox";
  const p = getMfaProvider();
  const owner = await account("owner", "AAROGYA_ADMIN", true);
  const other = await account("other", "AAROGYA_ADMIN", true);
  const bare = await account("bare", "NURSE", false);

  // ── S1 ──
  const current = hotp(owner.secret, stepAt(Date.now()));
  const plausible = ["000000", "123456", "", "true", "9999999"].filter((c) => c !== current);
  const plausibleStates = await Promise.all(plausible.map((c) => p.verify(owner.id, c).then((r) => r.state)));
  const fromOther = (await p.verify(owner.id, hotp(other.secret, stepAt(Date.now())))).state;
  const none = (await p.verify(bare.id, "123456")).state;
  report("S1: the provider is the authenticator; no authenticator: NOT_CONFIGURED; plausible codes and another account's code never verify",
    p === totpMfaProvider && p.name === "totp" && none === "NOT_CONFIGURED" && plausibleStates.every((s) => s === "FAILED") && fromOther === "FAILED",
    `none ${none}; plausible ${plausibleStates.join(",")}; other's code ${fromOther}`);

  // ── S2 ──
  const good = await nextStepCode(owner);
  const first = (await p.verify(owner.id, good)).state;
  const replay = (await p.verify(owner.id, good)).state;
  report("S2: the account's own current code is VERIFIED once; the same code again is FAILED", first === "VERIFIED" && replay === "FAILED", `${first}, then ${replay}`);

  // ── S3 ── a dangerous console action.
  await prisma.platformMember.createMany({ data: [{ userId: owner.id, role: "PLATFORM_OWNER" }, { userId: other.id, role: "PLATFORM_OWNER" }] });
  const actor = { userId: owner.id, role: "PLATFORM_OWNER" as const, memberId: "", email: owner.email, displayName: owner.displayName };
  const code = async (c: unknown) => requestDangerous(actor, "PHI_VOYAGE_ON", {}, "Step-up gate: a dangerous action", c).then(() => "OK", (e) => (e as { code?: string }).code ?? "ERR");
  const noCode = await code(undefined);
  const wrong = await code("000000");
  const fresh = await nextStepCode(owner);
  const ok = await code(fresh);
  const replayed = await code(fresh);
  await prisma.platformPendingAction.updateMany({ where: { requestedByUserId: owner.id, status: "PENDING" }, data: { status: "CANCELLED" } });
  report("S3: a dangerous console action: no code, a wrong code and a replayed code refused; a fresh code passes",
    noCode === "REAUTH" && wrong === "REAUTH" && ok === "OK" && replayed === "REAUTH", `no code ${noCode}, wrong ${wrong}, fresh ${ok}, replay ${replayed}`);

  // ── S4, S5 over HTTP ──
  // The email outbox (in-process above) is refused by a production server at startup: not passed to it.
  const { base, child } = await startServer({ EMAIL_PROVIDER: "" });
  try {
    const signIn = async (u: { email: string; id: string; secret: Buffer }) => {
      const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: u.email, password: PW }) });
      let cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      if ((await r.json().catch(() => ({}))).mfaRequired) {
        const r2 = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code: await nextStepCode(u) }) });
        cookie = r2.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      }
      return cookie;
    };
    const change = (cookie: string, body: Record<string, unknown>) => fetch(`${base}/api/scholar-auth/password/change`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ currentPassword: PW, newPassword: "a brand new long passphrase", ...body }) }).then(async (r) => `${r.status}${r.ok ? "" : `:${(await r.json().catch(() => ({}))).code ?? ""}`}`);
    const oc = await signIn(other);
    // A fresh step for the change (the sign-in used this one).
    await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 300));
    const c1 = await change(oc, {});
    const c2 = await change(oc, { code: "000000" });
    const c3 = await change(oc, { code: hotp(other.secret, stepAt(Date.now())) });
    const bc = await signIn(bare);
    const c4 = await change(bc, {});
    report("S4: changing one's password with an authenticator on: no code and a wrong code refused, a fresh code changes it; without one, the password suffices",
      c1 === "403:STEP_UP_REQUIRED" && c2 === "403:STEP_UP_REQUIRED" && c3 === "200" && c4 === "200", `no code ${c1}, wrong ${c2}, fresh ${c3}; no authenticator ${c4}`);
  } finally { child.kill(); }

  // ── S5 ── in-process: removing the authenticator (the route also checks the password: verify-postgres-auth-asvs A5).
  const { disableTotp } = await import("../src/lib/auth/totp");
  const noCodeOff = await disableTotp(owner.id, "000000").then(() => "OK", (e) => (e as { code?: string }).code);
  const off = await disableTotp(owner.id, await nextStepCode(owner)).then(() => "OK", (e) => (e as { code?: string }).code);
  report("S5: removing one's authenticator needs a fresh code (and the password, at the route)", noCodeOff === "INVALID_CODE" && off === "OK", `wrong ${noCodeOff}, fresh ${off}`);

  await prisma.platformMember.updateMany({ where: { userId: { in: [owner.id, other.id] } }, data: { removedAt: new Date() } });
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
