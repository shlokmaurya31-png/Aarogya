/**
 * Decision 2a — the authenticator is required for platform staff, HOSPITAL_ADMIN, MEDICAL_SUPERINTENDENT, QUALITY_LEAD,
 * DOCTOR and PHARMACIST, with 14 days to enrol from the first sign-in under the rule; offered, never required, to
 * everyone else. Over HTTP on the production build.
 *
 *   M1  each required role with a window, not enrolled, first sign-in: a session, and the date the authenticator is due
 *       (14 days); AAROGYA_ADMIN and HOSPITAL_ADMIN (no window): no session, only the enrolment step (security wave 1)
 *   M2  on day 13 still a session; on day 15: no session, a clear message, only the enrolment step
 *   M3  the enrolment step: the setup key once, the first code turns the app on and signs in; next time the code is asked
 *   M4  the enrolment note opens nothing else (not a session, not the code step)
 *   M6  a right code clears the account's code-attempt count; wrong codes are still limited (5 in 15 minutes)
 *   M5  the offered roles (patient, student; security wave 2: every record-reading role is required): sign in without one
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import type { Role } from "@prisma/client";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, hotp, stepAt } from "../src/lib/auth/totp";
import { MFA_NO_GRACE_ROLES, MFA_REQUIRED_ROLES } from "../src/lib/auth/mfaPolicy";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "harbour pepper violet lantern";
const day = 86_400_000;
let n = 0;
const xff = () => `10.234.${Math.floor(++n / 250)}.${n % 250}`;

async function main() {
  const make = async (role: Role, i = 0) => prisma.user.create({ data: { email: `mfareq-${role.toLowerCase()}-${i}-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role, displayName: `MFA ${role} ${i}` } });
  const { base, child } = await startServer();
  const signIn = async (email: string) => {
    const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email, password: PW }) });
    return { status: r.status, body: await r.json().catch(() => ({})), cookie: r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ") };
  };
  const signedIn = async (cookie: string) => !!((await (await fetch(`${base}/api/scholar-auth/me`, { headers: { cookie } })).json().catch(() => ({}))) as { user?: unknown }).user;
  try {
    // ── M1 ──
    const required = [...MFA_REQUIRED_ROLES];
    const m1: string[] = [];
    const users: Record<string, { id: string; email: string }> = {};
    for (const role of required) {
      const u = await make(role);
      users[role] = u;
      const s = await signIn(u.email);
      const since = (await prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { mfaRequiredSince: true } })).mfaRequiredSince;
      const due = s.body.mfaEnrolmentDueBy ? new Date(s.body.mfaEnrolmentDueBy).getTime() : 0;
      if (MFA_NO_GRACE_ROLES.has(role)) {
        if (!(s.status === 403 && s.body.code === "MFA_ENROLMENT_REQUIRED" && !(await signedIn(s.cookie)))) m1.push(`${role} (no window): ${s.status} ${s.body.code ?? ""}`);
      } else if (!(s.status === 200 && (await signedIn(s.cookie)) && since && Math.abs(due - since.getTime() - 14 * day) < 1000)) m1.push(`${role}: ${s.status}, due ${s.body.mfaEnrolmentDueBy ?? "—"}`);
    }
    report(`M1: each required role (${required.join(", ")}), not enrolled: a session and 14 days to enrol, except AAROGYA_ADMIN and HOSPITAL_ADMIN, which get only the enrolment step`, m1.length === 0 && JSON.stringify([...required].sort()) === JSON.stringify(["AAROGYA_ADMIN", "BILLING_STAFF", "DOCTOR", "FRONT_DESK", "HOSPITAL_ADMIN", "LAB_TECHNICIAN", "MEDICAL_SUPERINTENDENT", "NURSE", "PHARMACIST", "QUALITY_LEAD", "RADIOLOGY_TECH"]) && MFA_NO_GRACE_ROLES.size === 2, m1.join("; ") || `${required.length} roles`);

    // ── M2 ──
    const doc = users.DOCTOR;
    await prisma.user.update({ where: { id: doc.id }, data: { mfaRequiredSince: new Date(Date.now() - 13 * day) } });
    const d13 = await signIn(doc.email);
    const m2: string[] = [];
    const refused: Record<string, { cookie: string; body: Record<string, unknown> }> = {};
    for (const role of required) {
      await prisma.user.update({ where: { id: users[role].id }, data: { mfaRequiredSince: new Date(Date.now() - 15 * day) } });
      const s = await signIn(users[role].email);
      refused[role] = s;
      if (!(s.status === 403 && s.body.code === "MFA_ENROLMENT_REQUIRED" && /authenticator/i.test(String(s.body.error)) && !/aarogya_scholar_session=/.test(s.cookie) && /aarogya_mfa_enrol=/.test(s.cookie))) m2.push(`${role}: ${s.status} ${s.body.code ?? ""}`);
    }
    report("M2: day 13 still signs in; day 15, every required role: no session, a clear message, only the enrolment step",
      d13.status === 200 && (await signedIn(d13.cookie)) && m2.length === 0, `day 13: ${d13.status}; day 15: ${m2.join("; ") || "all refused"}`);

    // ── M4 (before using the note) ──
    const note = refused.PHARMACIST.cookie;
    const asSession = await signedIn(note);
    const asCode = (await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie: note }, body: JSON.stringify({ code: "123456" }) })).status;
    const asConsole = (await fetch(`${base}/api/account/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie: note }, body: JSON.stringify({ action: "begin" }) })).status;
    report("M4: the enrolment note opens nothing else (not a session, not the code step, not the account's settings)", !asSession && asCode === 401 && asConsole === 401, `me ${asSession}, code step ${asCode}, account ${asConsole}`);

    // ── M3 ──
    const enrol = (body: object) => fetch(`${base}/api/scholar-auth/enrol`, { method: "POST", headers: { "content-type": "application/json", cookie: note }, body: JSON.stringify(body) });
    const begin = await enrol({ action: "begin" });
    const key = (await begin.json()) as { secret: string };
    const wrong = await enrol({ action: "confirm", code: "000000" });
    const ok = await enrol({ action: "confirm", code: hotp(base32Decode(key.secret), stepAt(Date.now())) });
    const session = ok.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const next = await signIn(users.PHARMACIST.email);
    report("M3: the setup key once; a wrong code refused; the first right code turns the app on and signs in; next sign-in asks for the code",
      begin.status === 200 && !!key.secret && wrong.status === 400 && ok.status === 200 && (await signedIn(session)) && next.status === 200 && next.body.mfaRequired === true && !/aarogya_scholar_session=/.test(next.cookie),
      `begin ${begin.status}, wrong ${wrong.status}, right ${ok.status}, next ${next.status} ${next.body.mfaRequired ? "asks for the code" : ""}`);

    // ── M6 ── a right code clears the account's code-attempt count (wrong codes still count: 5 in 15 minutes)
    const codeStep = async (cookie: string, code: string) => (await fetch(`${base}/api/scholar-auth/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie, "x-forwarded-for": xff() }, body: JSON.stringify({ code }) })).status;
    const first = await signIn(users.PHARMACIST.email);
    const wrongs: number[] = [];
    for (let i = 0; i < 4; i++) wrongs.push(await codeStep(first.cookie, "000000"));
    await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 300)); // a step M3 didn't use (replay protection)
    const right = await codeStep(first.cookie, hotp(base32Decode(key.secret), stepAt(Date.now())));
    const again = await signIn(users.PHARMACIST.email);
    const after: number[] = [];
    for (let i = 0; i < 6; i++) after.push(await codeStep(again.cookie, "000000"));
    report("M6: 4 wrong codes then the right one signs in and clears the count; afterwards 5 wrong codes are refused and the 6th is limited",
      wrongs.every((x) => x === 401) && right === 200 && after.slice(0, 5).every((x) => x === 401) && after[5] === 429,
      `wrong ${wrongs.join(",")}, right ${right}, then ${after.join(",")}`);

    // ── M5 ──
    // Security wave 2: every role that reads records must have a second factor; only patients and students are offered one.
    const offered: Role[] = ["PATIENT", "STUDENT"];
    const m5: string[] = [];
    for (const role of offered) {
      const u = await make(role, 5);
      await prisma.user.update({ where: { id: u.id }, data: { mfaRequiredSince: new Date(Date.now() - 400 * day) } });
      const s = await signIn(u.email);
      if (!(s.status === 200 && !s.body.mfaEnrolmentDueBy && (await signedIn(s.cookie)))) m5.push(`${role}: ${s.status}`);
    }
    report("M5: the offered roles (patient, student) sign in without an authenticator, whatever the dates", m5.length === 0 && !offered.some((r) => MFA_REQUIRED_ROLES.has(r)), m5.join("; ") || `${offered.length} roles`);
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
