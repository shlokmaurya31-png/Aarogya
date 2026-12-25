/**
 * Decision 3b — reminders to set up the authenticator app before it's required (decision 2a).
 *
 *   R1  the sweep: a required role due in 6½ days gets the 7-day reminder (row and email); one due within a day gets
 *       only the 1-day one; nobody due later, nobody set up, and no offered role is reminded
 *   R2  a second sweep sends nothing again (one per kind and due date)
 *   R3  the same person a week later (now inside the last day): the 1-day reminder
 *   R4  over HTTP: after sign-in, every screen shows the banner with the days left and the in-app reminder; dismissing
 *       it keeps the banner; someone else's reminder can't be dismissed; nobody set up sees a banner
 *   R5  once the app is set up, the banner is gone
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { existsSync, readFileSync } from "node:fs";
import type { Role } from "@prisma/client";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, beginTotpEnrolment, confirmTotpEnrolment, hotp, stepAt } from "../src/lib/auth/totp";
import { DAY_MS, sweepMfaReminders } from "../src/lib/auth/mfaReminders";
import { EMAIL_OUTBOX_FILE } from "../src/lib/email/send";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
const PW = "orchard velvet compass lantern";
const WINDOW = 14 * DAY_MS;
const outbox = () => (existsSync(EMAIL_OUTBOX_FILE) ? readFileSync(EMAIL_OUTBOX_FILE, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { to: string; subject: string; text: string }) : []);
let n = 0;
const xff = () => `10.238.${Math.floor(++n / 250)}.${n % 250}`;

async function main() {
  process.env.EMAIL_PROVIDER = "outbox";
  const now = new Date();
  const make = async (name: string, role: Role, dueInDays: number) =>
    prisma.user.create({ data: { email: `mfarem-${name}-${tag}@verify.aarogya`, passwordHash: await hashPassword(PW), role, displayName: `Reminder ${name}`, mfaRequiredSince: new Date(now.getTime() - WINDOW + dueInDays * DAY_MS) } });
  const week = await make("week", "DOCTOR", 6.5);
  const day = await make("day", "PHARMACIST", 0.5);
  const later = await make("later", "HOSPITAL_ADMIN", 10);
  const setUp = await make("setup", "DOCTOR", 4);
  const b = await beginTotpEnrolment(setUp.id);
  await confirmTotpEnrolment(setUp.id, hotp(base32Decode(b.secret), stepAt(Date.now())));
  // Security wave 2: every record-reading role must enrol now; a patient is the role that is only offered it.
  const nurse = await make("patient", "PATIENT", 4);
  const ids = [week, day, later, setUp, nurse].map((u) => u.id);
  const rows = async () => prisma.mfaReminder.findMany({ where: { userId: { in: ids } }, select: { userId: true, kind: true, emailSentAt: true } });
  const mails = (u: { email: string }) => outbox().filter((m) => m.to === u.email);

  // ── R1 ──
  await sweepMfaReminders({ now });
  const r1 = await rows();
  const of = (u: { id: string }) => r1.filter((r) => r.userId === u.id).map((r) => `${r.kind}${r.emailSentAt ? "+email" : ""}`).join(",");
  report("R1: due in 6½ days: the 7-day reminder (row and email); within a day: only the 1-day one; not due yet, already set up, offered role: none",
    of(week) === "D7+email" && of(day) === "D1+email" && of(later) === "" && of(setUp) === "" && of(nurse) === "" && mails(week).length === 1 && /this week/.test(mails(week)[0].subject) && mails(day).length === 1 && /tomorrow/.test(mails(day)[0].subject),
    `week ${of(week)}, day ${of(day)}, later ${of(later) || "-"}, set up ${of(setUp) || "-"}, offered role ${of(nurse) || "-"}`);

  // ── R2 ──
  const before = outbox().length;
  await sweepMfaReminders({ now });
  report("R2: a second sweep sends nothing again", (await rows()).length === r1.length && outbox().length === before, `${(await rows()).length} rows, ${outbox().length - before} new emails`);

  // ── R3 ──
  await sweepMfaReminders({ now: new Date(now.getTime() + 6 * DAY_MS) });
  const weekKinds = (await rows()).filter((r) => r.userId === week.id).map((r) => r.kind).sort().join(",");
  report("R3: a week later, inside the last day: the 1-day reminder too", weekKinds === "D1,D7" && mails(week).length === 2, `${weekKinds}; ${mails(week).length} emails`);
  // Back to the present for HTTP: only the 7-day reminder exists for "now".
  await prisma.mfaReminder.deleteMany({ where: { userId: week.id, kind: "D1" } });

  // ── R4, R5 over HTTP ──
  const { base, child } = await startServer({ EMAIL_PROVIDER: "" });
  try {
    const signIn = async (email: string) => {
      const r = await fetch(`${base}/api/scholar-auth/login`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": xff() }, body: JSON.stringify({ email, password: PW }) });
      return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    };
    const page = (cookie: string, p: string) => fetch(base + p, { headers: { cookie } }).then((r) => r.text());
    const cw = await signIn(week.email);
    const screens = await Promise.all(["/account/password", "/account/authenticator", "/hospital-os"].map((p) => page(cw, p)));
    const bannerEverywhere = screens.every((h) => /data-testid="mfa-reminder-banner"/.test(h) && /7 days left|6 days left/.test(h));
    const notice = /data-testid="mfa-reminder-notice"/.test(screens[0]);
    const rem = await prisma.mfaReminder.findFirstOrThrow({ where: { userId: week.id, kind: "D7" } });
    const cd = await signIn(day.email);
    const othersDismiss = (await fetch(`${base}/api/account/mfa-reminder`, { method: "POST", headers: { "content-type": "application/json", cookie: cd }, body: JSON.stringify({ id: rem.id }) })).status;
    const dismiss = (await fetch(`${base}/api/account/mfa-reminder`, { method: "POST", headers: { "content-type": "application/json", cookie: cw }, body: JSON.stringify({ id: rem.id }) })).status;
    const after = await page(cw, "/account/password");
    const dayPage = await page(cd, "/account/password");
    const cs = await signIn(setUp.email); // asks for the code: no session, and no due-date hint
    report("R4: every screen shows the banner and days left, with the in-app reminder; dismissing it keeps the banner; another's can't be dismissed; urgent on the last day",
      bannerEverywhere && notice && othersDismiss === 404 && dismiss === 200 && /mfa-reminder-banner/.test(after) && !/mfa-reminder-notice/.test(after) && /1 day left/.test(dayPage) && /bg-red-700/.test(dayPage) && !/aarogya_mfa_due=/.test(cs),
      `banner on all ${screens.length}: ${bannerEverywhere}; notice ${notice}; other's dismiss ${othersDismiss}; dismiss ${dismiss}; set-up account hint ${/aarogya_mfa_due=/.test(cs)}`);

    // ── R5 ──
    const k = (await (await fetch(`${base}/api/account/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie: cw }, body: JSON.stringify({ action: "begin" }) })).json()) as { secret: string };
    const on = (await fetch(`${base}/api/account/mfa`, { method: "POST", headers: { "content-type": "application/json", cookie: cw }, body: JSON.stringify({ action: "confirm", code: hotp(base32Decode(k.secret), stepAt(Date.now())) }) })).status;
    const gone = !/mfa-reminder-banner/.test(await page(cw, "/account/password"));
    report("R5: once the app is set up, the banner is gone", on === 200 && gone, `confirm ${on}, banner gone ${gone}`);
  } finally { child.kill(); }
  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
