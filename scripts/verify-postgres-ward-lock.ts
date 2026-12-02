/**
 * Decision 2c — the ward tablet's screen lock (docs/SECURITY_CHECKLIST.md, V3.3.2's recorded exception), over HTTP.
 *
 *   W1  a nurse's session binds to a registered, active ward tablet of their facility; not to a revoked one, another
 *       facility's, or an unknown id
 *   W2  idle 5 minutes on the tablet: locked (every request refused) but not signed out
 *   W3  unlock: a wrong password refused; the nurse's own password unlocks; requests work again
 *   W4  a nurse with an authenticator unlocks with a current code
 *   W5  on the tablet, idle 45 minutes is still only locked; 12 hours ends it (unlock refused, sign in again)
 *   W6  every other device: 6 minutes idle is fine, 31 minutes ends the session (unchanged)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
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
const min = 60_000;
let n = 0;
const xff = () => `10.236.${Math.floor(++n / 250)}.${n % 250}`;

async function main() {
  const ward = await prisma.ward.findFirstOrThrow({ where: { facilityId: PUNE }, select: { id: true } });
  const otherFacility = await prisma.facility.findFirstOrThrow({ where: { id: { not: PUNE } }, select: { id: true } });
  const otherWard = await prisma.ward.findFirst({ where: { facilityId: otherFacility.id }, select: { id: true } });
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@amc-demo.aarogya" }, select: { id: true } });
  const device = await prisma.wardDevice.create({ data: { facilityId: PUNE, wardId: ward.id, label: `Lock gate ${tag}`, registeredByUserId: admin.id } });
  const revoked = await prisma.wardDevice.create({ data: { facilityId: PUNE, wardId: ward.id, label: `Lock gate revoked ${tag}`, registeredByUserId: admin.id, status: "REVOKED", revokedAt: new Date() } });
  const foreign = otherWard ? await prisma.wardDevice.create({ data: { facilityId: otherFacility.id, wardId: otherWard.id, label: `Lock gate other ${tag}`, registeredByUserId: admin.id } }) : null;
  const nurse = await staffUser(`ward-lock-nurse-${tag}@verify.aarogya`, "NURSE", PUNE);
  const nurse2 = await staffUser(`ward-lock-nurse2-${tag}@verify.aarogya`, "NURSE", PUNE);
  const b = await beginTotpEnrolment(nurse2.userId);
  const secret2 = base32Decode(b.secret);
  await confirmTotpEnrolment(nurse2.userId, hotp(secret2, stepAt(Date.now())));

  const { base, child } = await startServer();
  const post = (path: string, cookie: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify(body) });
  const signIn = async (email: string, secret?: Buffer, userId?: string) => {
    const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email, password: GATE_PASSWORD }) });
    let cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    if ((await r.json().catch(() => ({}))).mfaRequired && secret && userId) {
      await prisma.user.update({ where: { id: userId }, data: { mfaLastStep: null } });
      const r2 = await post("/api/scholar-auth/mfa", cookie, { code: hotp(secret, stepAt(Date.now())) });
      cookie = r2.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    }
    return cookie;
  };
  const me = async (cookie: string) => !!((await (await fetch(`${base}/api/scholar-auth/me`, { headers: { cookie } })).json().catch(() => ({}))) as { user?: unknown }).user;
  const idle = (userId: string, ms: number) => prisma.userSession.updateMany({ where: { userId, revokedAt: null }, data: { lastSeenAt: new Date(Date.now() - ms) } });
  try {
    // ── W1 ──
    const c = await signIn(nurse.email);
    const bad = await Promise.all([revoked.id, foreign?.id ?? "none", "not-a-device"].map((id) => post("/api/hospital/offline/device-session", c, { deviceId: id }).then((r) => r.status)));
    const bind = await post("/api/hospital/offline/device-session", c, { deviceId: device.id });
    const row = await prisma.userSession.findFirst({ where: { userId: nurse.userId, revokedAt: null }, select: { wardDeviceId: true } });
    report("W1: the session binds to a registered, active ward tablet of the nurse's facility; not a revoked one, another facility's, or an unknown id",
      bind.status === 200 && row?.wardDeviceId === device.id && bad.every((s) => s === 404), `bind ${bind.status}; revoked/foreign/unknown ${bad.join("/")}`);

    // ── W2 ──
    await idle(nurse.userId, 6 * min);
    const lockedMe = await me(c);
    const lockedPack = (await post("/api/hospital/offline/pack", c, { deviceId: device.id })).status;
    const notRevoked = (await prisma.userSession.count({ where: { userId: nurse.userId, revokedAt: null } })) === 1;
    report("W2: idle 5 minutes on the tablet: locked (requests refused), not signed out", !lockedMe && lockedPack === 401 && notRevoked, `me ${lockedMe}, ward list ${lockedPack}, session kept ${notRevoked}`);

    // ── W3 ──
    const wrong = (await post("/api/hospital/offline/unlock", c, { password: "not my password at all" })).status;
    const right = (await post("/api/hospital/offline/unlock", c, { password: GATE_PASSWORD })).status;
    const after = await me(c);
    const pack = (await post("/api/hospital/offline/pack", c, { deviceId: device.id })).status;
    report("W3: a wrong password refused; the nurse's own password unlocks; requests work again", wrong === 403 && right === 200 && after && pack !== 401, `wrong ${wrong}, right ${right}, me ${after}, ward list ${pack}`);

    // ── W4 ──
    const c2 = await signIn(nurse2.email, secret2, nurse2.userId);
    await post("/api/hospital/offline/device-session", c2, { deviceId: device.id });
    await idle(nurse2.userId, 6 * min);
    await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 300)); // a step the sign-in didn't use
    const byCode = (await post("/api/hospital/offline/unlock", c2, { code: hotp(secret2, stepAt(Date.now())) })).status;
    report("W4: a nurse with an authenticator unlocks with a current code", byCode === 200 && (await me(c2)), `${byCode}`);

    // ── W5 ──
    await idle(nurse.userId, 45 * min);
    const longIdle = (await post("/api/hospital/offline/unlock", c, { password: GATE_PASSWORD })).status;
    await prisma.userSession.updateMany({ where: { userId: nurse.userId, revokedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const pastTwelve = (await post("/api/hospital/offline/unlock", c, { password: GATE_PASSWORD })).status;
    report("W5: on the tablet, 45 minutes idle is still only locked; past 12 hours the session is over (sign in again)", longIdle === 200 && pastTwelve === 401, `45 min ${longIdle}, 12 h ${pastTwelve}`);

    // ── W6 ──
    const desk = await staffUser(`ward-lock-desk-${tag}@verify.aarogya`, "NURSE", PUNE);
    const cd = await signIn(desk.email);
    await idle(desk.userId, 6 * min);
    const six = await me(cd);
    await idle(desk.userId, 31 * min);
    const thirtyOne = await me(cd);
    report("W6: any other device: 6 minutes idle is fine; 31 minutes ends the session", six && !thirtyOne, `6 min ${six}, 31 min ${thirtyOne}`);
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
