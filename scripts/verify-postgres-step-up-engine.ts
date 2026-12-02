/**
 * Decision 3d — authenticator step-up for the engine's privilege-change and integration-key rules (privilege.grant,
 * integration.configure, integration.enable, integration.approveProduction); claims keep sign-in recency.
 *
 *   E1  privilege.grant, in the engine: a fresh sign-in alone is refused; a wrong code refused; a fresh code passes the
 *       step-up; the same code again refused
 *   E2  without an authenticator app: refused, with a message to set one up, however recent the sign-in
 *   E3  claims unchanged: a recent sign-in passes step-up with no code; a stale one is challenged
 *   E4  over HTTP, a hospital admin on the integration routes: configure and enable without a code → 401 step-up; with a
 *       fresh code (the x-aarogya-step-up-code header) configure goes through; disable (the fail-safe) needs none;
 *       approve-production is refused by role before step-up (a facility can't approve its own move to production)
 *   E5  integration.approveProduction for the platform admin who may approve it: no code → step-up; a fresh code passes
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { authorizeAccess } from "../src/lib/auth/authorize/engine";
import type { AuthorizationActor } from "../src/lib/auth/authorize/types";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { GATE_PASSWORD, staffUser } from "./lib/knowledgeGate";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PUNE = "fac-amc-pune";
let n = 0;
const xff = () => `10.240.${Math.floor(++n / 250)}.${n % 250}`;
const nextStep = () => new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 300));

async function main() {
  const admin = await staffUser(`stepup-engine-admin-${tag}@verify.aarogya`, "HOSPITAL_ADMIN", PUNE, { orgAdmin: true });
  const bare = await staffUser(`stepup-engine-bare-${tag}@verify.aarogya`, "HOSPITAL_ADMIN", PUNE, { orgAdmin: true });
  const b = await beginTotpEnrolment(admin.userId);
  const secret = base32Decode(b.secret);
  await confirmTotpEnrolment(admin.userId, hotp(secret, stepAt(Date.now())));
  const code = async () => { await prisma.user.update({ where: { id: admin.userId }, data: { mfaLastStep: null } }); return hotp(secret, stepAt(Date.now())); };
  const actorOf = async (userId: string, authAgeMs: number | null, stepUpCode: string | null = null): Promise<AuthorizationActor> => {
    const s = await prisma.hospitalStaffProfile.findUniqueOrThrow({ where: { userId }, select: { id: true, status: true } });
    return { userId, role: "HOSPITAL_ADMIN", staffId: s.id, staffStatus: s.status, facilityId: PUNE, organizationId: null, authAgeMs, stepUpCode };
  };
  const decide = async (actor: AuthorizationActor, action: string, type = "PRIVILEGE") => {
    const d = await authorizeAccess({ actor, action, resource: { type: type as "PRIVILEGE", facilityId: PUNE, dataClass: "OPERATIONAL" } }, { skipAudit: true });
    return { decision: d.decision, reason: d.reason, stepUpPassed: d.deniedAt !== "step-up" };
  };

  // ── E1 ──
  const noCode = await decide(await actorOf(admin.userId, 1_000), "privilege.grant");
  const wrong = await decide(await actorOf(admin.userId, 1_000, "000000"), "privilege.grant");
  const good = await code();
  const fresh = await decide(await actorOf(admin.userId, 1_000, good), "privilege.grant");
  const replay = await decide(await actorOf(admin.userId, 1_000, good), "privilege.grant");
  report("E1: privilege.grant: a fresh sign-in alone refused, a wrong code refused, a fresh code passes step-up, the same code again refused",
    noCode.decision === "REQUIRE_STEP_UP_AUTH" && wrong.decision === "REQUIRE_STEP_UP_AUTH" && fresh.stepUpPassed && replay.decision === "REQUIRE_STEP_UP_AUTH",
    `no code ${noCode.decision}, wrong ${wrong.decision}, fresh ${fresh.decision} (step-up passed ${fresh.stepUpPassed}), replay ${replay.decision}`);

  // ── E2 ──
  const none = await decide(await actorOf(bare.userId, 1_000, "123456"), "integration.configure", "INTEGRATION");
  report("E2: no authenticator app: refused with a message to set one up, however recent the sign-in",
    none.decision === "REQUIRE_STEP_UP_AUTH" && /needs an authenticator app/.test(none.reason), `${none.decision}: ${none.reason}`);

  // ── E3 ──
  const claimRecent = await decide(await actorOf(admin.userId, 1_000), "claim.submit", "CLAIM");
  const claimStale = await decide(await actorOf(admin.userId, 60 * 60_000), "claim.submit", "CLAIM");
  report("E3: claims keep sign-in recency: a recent sign-in passes step-up without a code; a stale one is challenged",
    claimRecent.stepUpPassed && claimStale.decision === "REQUIRE_STEP_UP_AUTH", `recent ${claimRecent.decision} (step-up passed ${claimRecent.stepUpPassed}), stale ${claimStale.decision}`);

  // ── E4 over HTTP ──
  const { base, child } = await startServer();
  try {
    const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email: admin.email, password: GATE_PASSWORD }) });
    let cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    await nextStep();
    const r2 = await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code: await code() }) });
    cookie = r2.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const call = (body: Record<string, unknown>, stepUp?: string) => fetch(`${base}/api/hospital/integrations`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff(), ...(stepUp ? { "x-aarogya-step-up-code": stepUp } : {}) }, body: JSON.stringify(body) })
      .then(async (res) => `${res.status}:${(await res.json().catch(() => ({}))).decision ?? ""}`);
    const cfg = { action: "configure", system: "FHIR", environment: "SANDBOX", reason: "Step-up engine gate" };
    const without = await Promise.all([call(cfg), call({ action: "enable", system: "FHIR" })]);
    const approve = await call({ action: "approveProduction", system: "FHIR", note: "gate" });
    await nextStep();
    const withCode = await call(cfg, await code());
    const disable = await call({ action: "disable", system: "FHIR", reason: "Step-up engine gate: the fail-safe" });
    report("E4: over HTTP: configure and enable need the code (401 step-up); with a fresh code configure goes through; disable needs none; a hospital admin can't approve production at all",
      without.every((s) => s === "401:REQUIRE_STEP_UP_AUTH") && withCode.startsWith("200") && !disable.startsWith("401") && approve === "403:DENY",
      `without ${without.join(", ")}; with a code ${withCode}; disable ${disable}; approve-production ${approve}`);
  } finally { child.kill(); }

  // ── E5 ── the platform admin, who holds interop:integration:approve.
  const { hashPassword } = await import("../src/lib/auth/password");
  const pa = await prisma.user.create({ data: { email: `stepup-engine-platform-${tag}@verify.aarogya`, passwordHash: await hashPassword(GATE_PASSWORD), role: "AAROGYA_ADMIN", displayName: "Step-up engine platform admin" } });
  const pb = await beginTotpEnrolment(pa.id);
  const psecret = base32Decode(pb.secret);
  await confirmTotpEnrolment(pa.id, hotp(psecret, stepAt(Date.now())));
  const pActor = (stepUpCode: string | null): AuthorizationActor => ({ userId: pa.id, role: "AAROGYA_ADMIN", staffId: null, staffStatus: null, facilityId: PUNE, organizationId: null, authAgeMs: 1_000, stepUpCode });
  const approveNoCode = await decide(pActor(null), "integration.approveProduction", "INTEGRATION");
  await prisma.user.update({ where: { id: pa.id }, data: { mfaLastStep: null } });
  const approveFresh = await decide(pActor(hotp(psecret, stepAt(Date.now()))), "integration.approveProduction", "INTEGRATION");
  report("E5: approve-production, for the platform admin who may: no code → step-up; a fresh code passes step-up",
    approveNoCode.decision === "REQUIRE_STEP_UP_AUTH" && approveFresh.stepUpPassed, `no code ${approveNoCode.decision}; fresh ${approveFresh.decision} (step-up passed ${approveFresh.stepUpPassed})`);
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
