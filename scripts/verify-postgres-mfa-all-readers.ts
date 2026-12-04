/**
 * Security wave 2 — a second factor for every role that can read patient records, with passkeys, recovery codes, an
 * admin-assisted reset and the ward tablet as alternatives. Over HTTP on the production build.
 *
 *   A1  every role with a record-read permission (doctor, nurse, front desk, lab, radiology, pharmacist, billing,
 *       hospital admin) must have a second factor: not enrolled, its first sign-in gives a session and 14 days (the
 *       hospital admin none: only the enrolment step); on day 15, only the enrolment step. Patients and students: never
 *   A2  a passkey instead of the app: enrolled at the enrolment step (a session and 10 recovery codes, shown once); the
 *       next sign-in asks for a second factor and the passkey answers it; a replayed assertion is refused
 *   A3  recovery codes are stored as HMACs only; one signs in once; used again, refused
 *   A4  a reset needs two hospital admins of the member's facility: the requester can't approve, nor the member, nor an
 *       admin of another facility; on approval the app, passkeys and codes are gone, sessions end, and the next sign-in
 *       is the enrolment step (no new window). Audited. (The platform path: verify-postgres-platform-console C5)
 *   A5  a registered ward tablet with its own credential: a nurse of its facility signs in with the password alone and
 *       the session works on that tablet; the same session cookie without the tablet's credential is refused; a doctor
 *       on the tablet, a nurse elsewhere and a revoked tablet still need the second factor
 *   A6  every factor change is in the audit trail
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { createHash } from "node:crypto";
import type { Role } from "@prisma/client";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { ROLE_PERMISSIONS } from "../src/lib/auth/permissions";
import { MFA_REQUIRED_ROLES, RECORD_READ_PERMISSIONS } from "../src/lib/auth/mfaPolicy";
import { ensurePrimaryMembership } from "../prisma/seedData/staffMembership";
import { startServer } from "./lib/appServer";
import { authenticator } from "./lib/softAuthenticator";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "lantern orchard copper meadow";
const PUNE = "fac-amc-pune";
const day = 86_400_000;
let n = 0;
const xff = () => `10.236.${Math.floor(++n / 250)}.${n % 250}`;

async function member(role: Role, facilityId: string | null = PUNE, i = 0) {
  const u = await prisma.user.create({ data: { email: `mfa-all-${role.toLowerCase()}-${i}-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role, displayName: `MFA ${role} ${i}` } });
  if (facilityId) await ensurePrimaryMembership(prisma, u.id, facilityId, { isAdmin: role === "HOSPITAL_ADMIN" });
  return u;
}
const cookieOf = (r: Response) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

async function main() {
  const { base, child } = await startServer({ EMAIL_PROVIDER: "" });
  const RP = { rpId: "127.0.0.1", origin: base };
  const post = async (path: string, body: unknown, cookie = "") => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify(body) });
    return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown>, cookie: cookieOf(r) };
  };
  const signIn = (email: string, cookie = "") => post("/api/scholar-auth/login", { email, password: PW }, cookie);
  // A route that needs a live session (401 without one).
  const me = async (cookie: string) => (await fetch(`${base}/api/account/sessions`, { headers: { cookie } })).status === 200;
  const t0 = new Date();
  try {
    // ── A1 ──
    const readers = (Object.entries(ROLE_PERMISSIONS) as [Role, readonly string[]][]).filter(([, p]) => p.some((x) => (RECORD_READ_PERMISSIONS as readonly string[]).includes(x))).map(([r]) => r as Role).filter((r) => r !== "PATIENT") as Role[];
    const expect = ["DOCTOR", "NURSE", "FRONT_DESK", "LAB_TECHNICIAN", "RADIOLOGY_TECH", "PHARMACIST", "BILLING_STAFF", "HOSPITAL_ADMIN"] as Role[];
    const a1: string[] = [];
    for (const role of expect) {
      if (!readers.includes(role) || !MFA_REQUIRED_ROLES.has(role)) { a1.push(`${role}: not required`); continue; }
      const u = await member(role);
      const first = await signIn(u.email);
      const firstOk = role === "HOSPITAL_ADMIN" ? first.status === 403 && first.body.code === "MFA_ENROLMENT_REQUIRED" : first.status === 200 && typeof first.body.mfaEnrolmentDueBy === "string" && Math.abs(Date.parse(String(first.body.mfaEnrolmentDueBy)) - Date.now() - 14 * day) < 120_000;
      await prisma.user.update({ where: { id: u.id }, data: { mfaRequiredSince: new Date(Date.now() - 15 * day) } });
      const late = await signIn(u.email);
      if (!firstOk || late.status !== 403 || late.body.code !== "MFA_ENROLMENT_REQUIRED" || /aarogya_scholar_session=/.test(late.cookie)) a1.push(`${role}: first ${first.status}, day 15 ${late.status}`);
    }
    const offered: string[] = [];
    for (const role of ["PATIENT", "STUDENT"] as Role[]) {
      const u = await member(role, null);
      await prisma.user.update({ where: { id: u.id }, data: { mfaRequiredSince: new Date(Date.now() - 400 * day) } });
      const s = await signIn(u.email);
      if (s.status !== 200 || s.body.mfaEnrolmentDueBy || MFA_REQUIRED_ROLES.has(role)) offered.push(`${role} ${s.status}`);
    }
    report("A1: every record-reading role must have a second factor (14 days; the hospital admin none); patients and students are only offered one",
      a1.length === 0 && offered.length === 0 && expect.every((r) => readers.includes(r)), [...a1, ...offered].join("; ") || `${expect.length} roles`);

    // ── A2 ──
    const nurse = await member("NURSE", PUNE, 1);
    await prisma.user.update({ where: { id: nurse.id }, data: { mfaRequiredSince: new Date(Date.now() - 15 * day) } });
    const step = await signIn(nurse.email);
    const key = authenticator(-7);
    const opts = await post("/api/scholar-auth/enrol", { action: "passkey-options" }, step.cookie);
    const pk = opts.body.publicKey as { challenge: string };
    const reg = key.create(Buffer.from(pk.challenge, "base64url"), RP.origin, RP.rpId);
    const enrolled = await post("/api/scholar-auth/enrol", { action: "passkey-finish", challengeId: opts.body.challengeId, name: "Gate passkey", ...reg }, step.cookie);
    const codes = (enrolled.body.recoveryCodes ?? []) as string[];
    const again = await signIn(nurse.email);
    const sOpts = await post("/api/scholar-auth/mfa", { action: "passkey-options" }, again.cookie);
    const sPk = sOpts.body.publicKey as { challenge: string };
    key.setCounter(1);
    const assertion = { challengeId: sOpts.body.challengeId, credentialId: key.credentialId.toString("base64url"), ...key.get(Buffer.from(sPk.challenge, "base64url"), RP.origin, RP.rpId) };
    const viaPasskey = await post("/api/scholar-auth/mfa", { passkey: assertion }, again.cookie);
    const third = await signIn(nurse.email);
    key.setCounter(2);
    const replay = await post("/api/scholar-auth/mfa", { passkey: assertion }, third.cookie);
    report("A2: a passkey instead of the app: enrolled at the enrolment step (session and 10 codes once); it answers the next sign-in; a replayed assertion is refused",
      enrolled.status === 200 && /aarogya_scholar_session=/.test(enrolled.cookie) && codes.length === 10 && again.body.mfaRequired === true && (again.body.factors as string[] | undefined)?.includes("passkey") === true
        && viaPasskey.status === 200 && (await me(viaPasskey.cookie)) && replay.status === 401,
      `enrol ${enrolled.status} (${codes.length} codes), next ${again.status} ${JSON.stringify(again.body.factors)}, passkey ${viaPasskey.status}, replay ${replay.status}`);

    // ── A3 ──
    const rows = await prisma.mfaRecoveryCode.findMany({ where: { userId: nurse.id }, select: { codeHash: true } });
    const plainStored = rows.some((r) => codes.some((c) => r.codeHash.includes(c.replace("-", ""))));
    const s4 = await signIn(nurse.email);
    const viaCode = await post("/api/scholar-auth/mfa", { recoveryCode: codes[0] }, s4.cookie);
    const s5 = await signIn(nurse.email);
    const reused = await post("/api/scholar-auth/mfa", { recoveryCode: codes[0] }, s5.cookie);
    report("A3: recovery codes kept as HMACs only; one signs in once; used again, refused",
      rows.length === 10 && !plainStored && viaCode.status === 200 && (await me(viaCode.cookie)) && reused.status === 401,
      `stored ${rows.length}, plaintext ${plainStored}, first use ${viaCode.status}, reuse ${reused.status}`);

    // ── A4 ──
    const admin1 = await member("HOSPITAL_ADMIN", PUNE, 1), admin2 = await member("HOSPITAL_ADMIN", PUNE, 2);
    const noidaFac = await prisma.facility.findFirst({ where: { id: { not: PUNE } }, select: { id: true } });
    const otherAdmin = await member("HOSPITAL_ADMIN", noidaFac!.id, 3);
    const loggedIn = async (u: { id: string; email: string }) => {
      const b = await beginTotpEnrolment(u.id); const secret = base32Decode(b.secret);
      await confirmTotpEnrolment(u.id, hotp(secret, stepAt(Date.now())));
      await prisma.user.update({ where: { id: u.id }, data: { mfaLastStep: null } });
      const s = await signIn(u.email);
      return (await post("/api/scholar-auth/mfa", { code: hotp(secret, stepAt(Date.now())) }, s.cookie)).cookie;
    };
    const [c1, c2, c3] = [await loggedIn(admin1), await loggedIn(admin2), await loggedIn(otherAdmin)];
    const victim = await member("DOCTOR", PUNE, 2);
    const vb = await beginTotpEnrolment(victim.id); await confirmTotpEnrolment(victim.id, hotp(base32Decode(vb.secret), stepAt(Date.now())));
    await prisma.mfaRecoveryCode.create({ data: { userId: victim.id, codeHash: `gate-${tag}` } });
    const victimSession = await prisma.userSession.create({ data: { userId: victim.id, tokenHash: createHash("sha256").update(`gate-victim-${tag}`).digest("hex"), expiresAt: new Date(Date.now() + day) } });
    const asked = await post("/api/hospital/security/mfa-resets", { userId: victim.id, reason: "Gate: phone lost, no recovery codes", facilityId: PUNE }, c1);
    const id = String(asked.body.id ?? "");
    const selfApprove = await post(`/api/hospital/security/mfa-resets/${id}`, { decision: "approve", facilityId: PUNE }, c1);
    const otherFac = await post(`/api/hospital/security/mfa-resets/${id}`, { decision: "approve", facilityId: noidaFac!.id }, c3);
    const before = await prisma.user.findUniqueOrThrow({ where: { id: victim.id }, select: { mfaEnabledAt: true } });
    const approved = await post(`/api/hospital/security/mfa-resets/${id}`, { decision: "approve", facilityId: PUNE }, c2);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: victim.id }, select: { mfaEnabledAt: true, mfaTotpSecret: true } });
    const codesLeft = await prisma.mfaRecoveryCode.count({ where: { userId: victim.id } });
    const sessionEnded = !!(await prisma.userSession.findUniqueOrThrow({ where: { id: victimSession.id } })).revokedAt;
    const next = await signIn(victim.email);
    report("A4: a reset needs a second admin of the facility (not the requester, nor another facility's); then factors gone, sessions ended, enrolment step next",
      asked.status === 200 && selfApprove.status === 403 && otherFac.status === 404 && !!before.mfaEnabledAt && approved.status === 200 && approved.body.status === "EXECUTED"
        && !after.mfaEnabledAt && !after.mfaTotpSecret && codesLeft === 0 && sessionEnded && next.status === 403 && next.body.code === "MFA_ENROLMENT_REQUIRED",
      `ask ${asked.status}, self ${selfApprove.status}, other facility ${otherFac.status}, approve ${approved.status} ${approved.body.status}, codes ${codesLeft}, session ended ${sessionEnded}, next ${next.status}`);

    // ── A5 ──
    const ward = await prisma.ward.findFirstOrThrow({ where: { facilityId: PUNE }, select: { id: true } });
    const device = await prisma.wardDevice.create({ data: { facilityId: PUNE, wardId: ward.id, label: `MFA tablet ${tag}`, registeredByUserId: admin1.id } });
    const issued = await post(`/api/hospital/offline/devices/${device.id}/credential`, { facilityId: PUNE }, c1);
    const tablet = issued.cookie.split("; ").find((c) => c.startsWith("aarogya_ward_device=")) ?? "";
    const wardNurse = await member("NURSE", PUNE, 2);
    const wb = await beginTotpEnrolment(wardNurse.id); await confirmTotpEnrolment(wardNurse.id, hotp(base32Decode(wb.secret), stepAt(Date.now())));
    const onTablet = await signIn(wardNurse.email, tablet);
    const sessionOnly = onTablet.cookie.split("; ").find((c) => c.startsWith("aarogya_scholar_session=")) ?? "";
    const works = await me(`${sessionOnly}; ${tablet}`);
    const elsewhere = await me(sessionOnly);
    const doctorOnTablet = await signIn((await member("DOCTOR", PUNE, 3).then(async (d) => { const b = await beginTotpEnrolment(d.id); await confirmTotpEnrolment(d.id, hotp(base32Decode(b.secret), stepAt(Date.now()))); return d; })).email, tablet);
    const nurseOffTablet = await signIn(wardNurse.email);
    await prisma.wardDevice.update({ where: { id: device.id }, data: { status: "REVOKED", revokedAt: new Date() } });
    const revoked = await signIn(wardNurse.email, tablet);
    report("A5: on a registered tablet a nurse of its facility signs in with the password; that session works only with the tablet's credential; others still need the factor",
      issued.status === 200 && !!tablet && onTablet.status === 200 && onTablet.body.secondFactor === "WARD_DEVICE" && works && !elsewhere
        && doctorOnTablet.body.mfaRequired === true && nurseOffTablet.body.mfaRequired === true && revoked.body.mfaRequired === true,
      `credential ${issued.status}, tablet sign-in ${onTablet.status} ${onTablet.body.secondFactor}, with credential ${works}, without ${elsewhere}, doctor ${doctorOnTablet.body.mfaRequired}, off tablet ${nurseOffTablet.body.mfaRequired}, revoked ${revoked.body.mfaRequired}`);

    // ── A6 ──
    const types = new Set((await prisma.auditEvent.findMany({ where: { createdAt: { gte: t0 } }, select: { type: true } })).map((a) => a.type));
    const want = ["security.mfa.passkeyAdded", "security.mfa.recoveryCodesIssued", "security.mfa.recoveryCodeUsed", "security.mfa.resetRequested", "security.mfa.reset", "security.wardDevice.credentialIssued", "security.session.wardDeviceSignIn"];
    report("A6: passkeys, recovery codes, resets and tablet sign-ins are each audited", want.every((w) => types.has(w)), want.filter((w) => !types.has(w)).join(", ") || "all present");
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
