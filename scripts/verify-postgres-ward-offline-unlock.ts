/**
 * Decision 3c — offline unlock on a registered ward tablet, server side over HTTP (the tablet side: unit tests in
 * src/lib/ward/offlineUnlock.test.ts and the offline journey in e2e/offline-ward.spec.ts).
 *
 *   O1  issued only after the nurse's password is checked online, only for an active tablet of their facility: a salt,
 *       scrypt parameters at least the server's, an expiry at the facility's offline limit; no hash in the response;
 *       nothing secret stored (the tablet's derived verifier appears nowhere in the database)
 *   O2  a per-device salt (two tablets, two salts); a new issue replaces the old one
 *   O3  the status check (no session needed) answers only { valid }: true while good; false for another tablet's id
 *   O4  a password change online ends it at next sync
 *   O5  revoking the tablet, locking the account, or passing the offline limit ends it
 *   O6  the tablet's check against the issue: the right password matches, a wrong one doesn't (the same derivation
 *       the browser runs)
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { prisma } from "../src/lib/db";
import { SCRYPT_PARAMS } from "../src/lib/auth/password";
import { deriveVerifier } from "../src/lib/ward/offlineUnlock";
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
const xff = () => `10.239.${Math.floor(++n / 250)}.${n % 250}`;

async function main() {
  const ward = await prisma.ward.findFirstOrThrow({ where: { facilityId: PUNE }, select: { id: true } });
  const other = await prisma.ward.findFirstOrThrow({ where: { facilityId: { not: PUNE } }, select: { id: true, facilityId: true } });
  const admin = await prisma.user.findUniqueOrThrow({ where: { email: "admin@amc-demo.aarogya" }, select: { id: true } });
  const dev = (label: string, facilityId = PUNE, wardId = ward.id) => prisma.wardDevice.create({ data: { facilityId, wardId, label: `${label} ${tag}`, registeredByUserId: admin.id } });
  const tabA = await dev("Offline unlock A"), tabB = await dev("Offline unlock B"), tabR = await dev("Offline unlock revoked"), foreign = await dev("Offline unlock other", other.facilityId, other.id);
  await prisma.wardDevice.update({ where: { id: tabR.id }, data: { status: "REVOKED", revokedAt: new Date() } });
  const nurse = await staffUser(`ward-offline-${tag}@verify.aarogya`, "NURSE", PUNE);
  const nurse2 = await staffUser(`ward-offline2-${tag}@verify.aarogya`, "NURSE", PUNE);
  const hours = (await prisma.facility.findUniqueOrThrow({ where: { id: PUNE }, select: { offlinePackHours: true } })).offlinePackHours;

  const { base, child } = await startServer();
  const post = (path: string, body: unknown, cookie = "") => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify(body) });
  const signIn = async (email: string, password = GATE_PASSWORD) => (await post("/api/scholar-auth/login", { email, password })).headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const status = async (deviceId: string, verifierId: string) => { const r = await post("/api/hospital/offline/verifier-status", { deviceId, verifierId }); return { code: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> }; };
  try {
    // ── O1 ──
    const c = await signIn(nurse.email);
    const t0 = Date.now();
    const wrong = (await post("/api/hospital/offline/verifier", { deviceId: tabA.id, password: "not the password" }, c)).status;
    const noPw = (await post("/api/hospital/offline/verifier", { deviceId: tabA.id }, c)).status;
    const bad = await Promise.all([tabR.id, foreign.id, "no-such-device"].map((d) => post("/api/hospital/offline/verifier", { deviceId: d, password: GATE_PASSWORD }, c).then((r) => r.status)));
    const noSession = (await post("/api/hospital/offline/verifier", { deviceId: tabA.id, password: GATE_PASSWORD })).status;
    const r1 = await post("/api/hospital/offline/verifier", { deviceId: tabA.id, password: GATE_PASSWORD }, c);
    const v1 = await r1.json() as { id: string; salt: string; logN: number; r: number; p: number; keyLength: number; expiresAt: string };
    if (r1.status !== 200) throw new Error(`O1: the issue was refused: ${r1.status} ${JSON.stringify(v1).slice(0, 200)} (wrong ${wrong}, none ${noPw}, others ${bad.join("/")}, no session ${noSession})`);
    const keys = Object.keys(v1).sort().join(",");
    const strong = v1.logN >= SCRYPT_PARAMS.logN && v1.r >= SCRYPT_PARAMS.r && v1.p >= SCRYPT_PARAMS.p && v1.keyLength >= SCRYPT_PARAMS.keyLength && v1.salt.length >= 32;
    const expiryOk = Math.abs(Date.parse(v1.expiresAt) - t0 - hours * 3_600_000) < 60_000;
    const bound = (await prisma.userSession.findFirst({ where: { userId: nurse.userId, revokedAt: null }, select: { wardDeviceId: true } }))?.wardDeviceId === tabA.id;
    const derived = await deriveVerifier(GATE_PASSWORD, v1);
    const row = await prisma.$queryRaw<{ t: string }[]>`SELECT row_to_json(v)::text AS t FROM "WardOfflineVerifier" v WHERE id = ${v1.id}`;
    const stored = !row[0].t.includes(derived) && !/"(verifier|hash|password)\w*"/i.test(row[0].t);
    report("O1: issued only after the password is checked online, for an active tablet of the nurse's facility: a salt, parameters at least the server's, the facility's offline limit; no hash returned or stored",
      r1.status === 200 && wrong === 403 && noPw === 403 && bad.every((s) => s === 404) && noSession === 401 && keys === "expiresAt,id,keyLength,logN,p,r,salt" && strong && expiryOk && bound && stored,
      `wrong ${wrong}, none ${noPw}, revoked/foreign/unknown ${bad.join("/")}, no session ${noSession}; issue ${r1.status} [${keys}] N=2^${v1.logN} r=${v1.r} p=${v1.p}; ${hours} h limit ${expiryOk}; bound ${bound}; nothing secret stored ${stored}`);

    // ── O2 ──
    const vB = await (await post("/api/hospital/offline/verifier", { deviceId: tabB.id, password: GATE_PASSWORD }, c)).json() as { id: string; salt: string };
    const v2 = await (await post("/api/hospital/offline/verifier", { deviceId: tabA.id, password: GATE_PASSWORD }, c)).json() as { id: string; salt: string };
    const [s1, s2] = [await status(tabA.id, v1.id), await status(tabA.id, v2.id)];
    report("O2: a per-device salt (two tablets, two salts); a new issue on the same tablet replaces the old one",
      vB.salt !== v1.salt && v2.salt !== v1.salt && s1.body.valid === false && s2.body.valid === true, `salts differ ${vB.salt !== v1.salt && v2.salt !== v1.salt}; old ${s1.body.valid}, new ${s2.body.valid}`);

    // ── O3 ──
    const otherDevice = await status(tabB.id, v2.id);
    const junk = await status(tabA.id, "nope");
    report("O3: the status check needs no session and answers only { valid }: true while good, false for another tablet's id or a made-up one",
      s2.code === 200 && Object.keys(s2.body).join() === "valid" && otherDevice.body.valid === false && junk.body.valid === false, `good ${s2.body.valid}, another tablet ${otherDevice.body.valid}, made up ${junk.body.valid}`);

    // ── O4 ──
    const changed = (await post("/api/scholar-auth/password/change", { currentPassword: GATE_PASSWORD, newPassword: "a fresh ward passphrase 2026" }, c)).status;
    const afterChange = await status(tabA.id, v2.id);
    report("O4: a password change online ends the offline unlock at next sync", changed === 200 && afterChange.body.valid === false, `change ${changed}; after ${afterChange.body.valid}`);

    // ── O5 ──
    const c2 = await signIn(nurse2.email);
    const issue2 = async (d: string) => (await (await post("/api/hospital/offline/verifier", { deviceId: d, password: GATE_PASSWORD }, c2)).json()) as { id: string };
    const a = await issue2(tabA.id);
    await prisma.wardOfflineVerifier.update({ where: { id: a.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = (await status(tabA.id, a.id)).body.valid;
    const b = await issue2(tabB.id);
    await prisma.wardDevice.update({ where: { id: tabB.id }, data: { status: "REVOKED", revokedAt: new Date() } });
    const revokedTab = (await status(tabB.id, b.id)).body.valid;
    const tabC = await dev("Offline unlock C");
    const c3 = await signIn(nurse2.email);
    const cc = (await (await post("/api/hospital/offline/verifier", { deviceId: tabC.id, password: GATE_PASSWORD }, c3)).json()) as { id: string };
    const goodBefore = (await status(tabC.id, cc.id)).body.valid;
    await prisma.user.update({ where: { id: nurse2.userId }, data: { lockedAt: new Date() } });
    const lockedAcct = (await status(tabC.id, cc.id)).body.valid;
    report("O5: past the facility's offline limit, a revoked tablet, or a locked account: no longer good",
      expired === false && revokedTab === false && goodBefore === true && lockedAcct === false, `expired ${expired}, revoked tablet ${revokedTab}, locked account ${goodBefore} → ${lockedAcct}`);

    // ── O6 ──
    const right = (await deriveVerifier(GATE_PASSWORD, v1)) === derived;
    const wrongPw = (await deriveVerifier("not the password", v1)) === derived;
    report("O6: the tablet's check against the issue: the right password matches, a wrong one doesn't", right && !wrongPw, `right ${right}, wrong ${wrongPw}`);
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
