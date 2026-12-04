/**
 * Security wave 1 — self-registration answers the same whatever matches, and an account is usable once its email is
 * confirmed.
 *
 *   N1  patient registration: a new email, an email that already has an account, and a new email whose details match
 *       a hospital record all get the same answer (202, identical body) and no session
 *   N2  student registration: a new and an existing email get the same answer and no session
 *   N3  an existing address: nothing is created (it gets a note); a new address: a pending account and a confirmation
 *       link; neither email carries anything about a hospital record (the texts checked in-process)
 *   N4  a new account can't sign in before its email is confirmed (only after the right password); the link signs
 *       its owner in, and only then does the app show the record it matched; the link works once
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
process.env.EMAIL_PROVIDER = "outbox";
import { readFile } from "node:fs/promises";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { EMAIL_OUTBOX_FILE } from "../src/lib/email/send";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "tamarind monsoon ladder kite";
const mails = async (to: string) => (await readFile(EMAIL_OUTBOX_FILE, "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { to: string; subject?: string; text: string }).filter((m) => m.to === to);

async function main() {
  const existing = await prisma.user.create({ data: { email: `rn-existing-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role: "PATIENT", displayName: "Existing" } });
  const record = await prisma.patient.findFirstOrThrow({ where: { facilityId: "fac-amc-pune", phone: { not: null }, dob: { not: null } }, select: { fullName: true, phone: true, dob: true, sex: true, uhid: true } });
  const { base, child } = await startServer({ EMAIL_PROVIDER: "" });
  let n = 0;
  const xff = () => `10.251.${Math.floor(++n / 250)}.${n % 250}`;
  const post = async (path: string, body: unknown) => {
    const r = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify(body) });
    return { status: r.status, text: await r.text(), session: r.headers.getSetCookie().some((c) => c.startsWith("aarogya_scholar_session=")) };
  };
  try {
    // ── N1 ──
    const fresh = `rn-new-${tag}@verify.aarogya`, matched = `rn-match-${tag}@verify.aarogya`;
    const a = await post("/api/patient/register", { fullName: `Neutral New ${tag}`, email: fresh, password: PW, sex: "F" });
    const b = await post("/api/patient/register", { fullName: "Someone Else", email: existing.email, password: PW, sex: "F" });
    const c = await post("/api/patient/register", { fullName: record.fullName, email: matched, password: PW, sex: record.sex ?? "F", phone: record.phone, dob: record.dob!.toISOString().slice(0, 10) });
    report("N1: new, existing and record-matching registrations get the same answer and no session",
      [a, b, c].every((x) => x.status === 202 && !x.session) && a.text === b.text && b.text === c.text && !c.text.includes(record.uhid) && !/record|••/.test(c.text), `${a.status}/${b.status}/${c.status}; same body ${a.text === b.text && b.text === c.text}`);

    // ── N2 ──
    const form = (email: string) => { const f = new FormData(); for (const [k, v] of Object.entries({ fullLegalName: `Neutral Student ${tag}`, email, password: PW, institutionName: "Gate Medical College", course: "MBBS", learningTrack: "MEDICINE", academicYear: "2", enrollmentYear: "2024", expectedGraduation: "2029", verificationMethod: "MANUAL_REVIEW" })) f.set(k, v); return f; };
    const sPost = async (email: string) => { const r = await fetch(`${base}/api/student/register`, { method: "POST", headers: { "x-forwarded-for": xff() }, body: form(email) }); return { status: r.status, text: await r.text(), session: r.headers.getSetCookie().some((x) => x.startsWith("aarogya_scholar_session=")) }; };
    const sNew = await sPost(`rn-student-${tag}@verify.aarogya`), sOld = await sPost(existing.email);
    report("N2: student registration with a new and an existing email: the same answer, no session", sNew.status === sOld.status && sNew.text === sOld.text && !sNew.session && !sOld.session && sNew.status === 202, `${sNew.status}/${sOld.status} ${sNew.text.slice(0, 80)}`);

    // ── N3 ──
    const { sendAccountExistsEmail, sendVerificationEmail } = await import("../src/lib/auth/emailVerification");
    const extra = await prisma.user.count({ where: { email: existing.email } });
    const pend = await prisma.user.findMany({ where: { email: { in: [fresh, matched] } }, select: { email: true, emailVerificationPending: true } });
    const probe = `rn-probe-${tag}@verify.aarogya`;
    await sendVerificationEmail(existing.id, probe);
    await sendAccountExistsEmail(probe);
    const texts = (await mails(probe)).map((m) => m.text);
    report("N3: an existing address: nothing created; new addresses: pending accounts; the emails carry a link or a note, never a record",
      extra === 1 && pend.length === 2 && pend.every((u) => u.emailVerificationPending) && texts.some((t) => /verify-email\?token=/.test(t)) && texts.some((t) => /already has one/.test(t)) && !texts.some((t) => t.includes(record.uhid) || /record with us|front desk/i.test(t)),
      `existing rows ${extra}, pending ${pend.map((u) => u.emailVerificationPending).join("/")}, texts ${texts.length}`);

    // ── N4 ──
    const before = await post("/api/scholar-auth/login", { email: matched, password: PW });
    const wrongPw = await post("/api/scholar-auth/login", { email: matched, password: "not the right password at all" });
    // (A production server sends real email; the link is minted here exactly as the emailed one is.)
    const { createEmailVerificationToken } = await import("../src/lib/auth/emailVerification");
    const matchedUser = await prisma.user.findUniqueOrThrow({ where: { email: matched }, select: { id: true } });
    const link = `${base}/api/auth/verify-email?token=${encodeURIComponent(createEmailVerificationToken(matchedUser.id))}`;
    const open1 = await fetch(link, { redirect: "manual" });
    const cookie = open1.headers.getSetCookie().map((x) => x.split(";")[0]).join("; ");
    const linkState = await (await fetch(`${base}/api/patient/link`, { headers: { cookie } })).json().catch(() => ({}));
    const open2 = await fetch(link, { redirect: "manual" });
    const after = await post("/api/scholar-auth/login", { email: matched, password: PW });
    report("N4: no sign-in before the email is confirmed; the link signs in and the app then shows the record it matched; the link works once",
      before.status === 403 && /EMAIL_NOT_CONFIRMED/.test(before.text) && wrongPw.status === 401 && open1.status >= 300 && open1.status < 400 && /aarogya_scholar_session=/.test(cookie) && !!(linkState as { status?: unknown }).status && open2.headers.getSetCookie().length === 0 && /confirm=invalid/.test(open2.headers.get("location") ?? "") && after.status === 200,
      `before ${before.status}, wrong password ${wrongPw.status}, link ${open1.status}, link status ${JSON.stringify(linkState).slice(0, 60)}, second ${open2.status} ${open2.headers.get("location")}, after ${after.status}`);
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
