/**
 * RAG Phase 7b, step 3 — OWASP ASVS 4.0.3 level 2, authentication and session management, over HTTP on the
 * production build (and, for the email notices, in-process with the outbox: a production server refuses it).
 *
 *   A1  V2.1: a new password under 12 characters, a commonly breached one, or the account's email is refused at
 *       registration; a passphrase is accepted. Nothing echoes the password.
 *   A2  V2.4: a hash at the old parameters signs in and is replaced by scrypt N=2^15, r=8, p=3 at that sign-in
 *   A3  V3.3.4: two sign-ins are two sessions in the person's list (this one marked); ending the other needs the
 *       password, and that device's cookie stops working at once; another person's session can't be ended
 *   A4  V3.3.2: a session idle for 30 minutes, or 12 hours old, no longer works; a cookie from before (no session
 *       id) no longer works
 *   A4b …and a screen refreshing itself on a timer doesn't keep a session alive
 *   A5  V2.7/V2.8: with an authenticator app on, the password alone gives no session (only the code does); a wrong
 *       code, and the same code twice, are refused; removing the app needs the password and a code
 *   A6  V2.2.3: each change is followed by an email to the account holder naming it, with no secret in it
 *
 * Usage: through `npm run verify:all`.
 */
import "./lib/gateBootstrap";
import { purposeKey } from "../src/lib/auth/keys";
import { createHash, randomBytes, scrypt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { prisma } from "../src/lib/db";
import { hashPassword } from "../src/lib/auth/password";
import { base32Decode, hotp, stepAt } from "../src/lib/auth/totp";
import { EMAIL_OUTBOX_FILE } from "../src/lib/email/send";
import { startServer } from "./lib/appServer";

let pass = 0, fail = 0;
function report(name: string, ok: boolean, detail?: string) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
  if (ok) pass += 1; else fail += 1;
}
const tag = Date.now().toString(36);
let ipN = 0;
const ip = () => `10.231.${Math.floor(++ipN / 250)}.${ipN % 250}`;
const PW = "river lantern copper kettle";

async function main() {
  const { base, child } = await startServer();
  const post = (path: string, body: unknown, cookie?: string, ua?: string) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...(cookie ? { cookie } : {}), ...(ua ? { "user-agent": ua } : {}) }, body: JSON.stringify(body), redirect: "manual" });
  const get = (path: string, cookie?: string) => fetch(base + path, { headers: { "x-forwarded-for": ip(), ...(cookie ? { cookie } : {}) } });
  const cookieOf = (r: Response) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const signIn = async (email: string, password = PW, ua?: string) => { const r = await post("/api/scholar-auth/login", { email, password }, undefined, ua); return { r, cookie: cookieOf(r), body: await r.json().catch(() => ({})) }; };
  // Signed in: "me" names the user (signed out, it answers { user: null }).
  const alive = async (cookie: string) => { const r = await get("/api/scholar-auth/me", cookie); return r.status === 200 && !!((await r.json().catch(() => null)) as { user?: unknown } | null)?.user; };
  const user = async (suffix: string, passwordHash?: string) => prisma.user.create({ data: { email: `asvs-${suffix}-${tag}@verify.aarogya`, passwordHash: passwordHash ?? (await hashPassword(PW)), role: "PATIENT", displayName: `ASVS ${suffix}` } });

  try {
    // ── A1 ──
    const reg = (password: string, n: number) => post("/api/patient/register", { fullName: `Asva Gate ${n}`, email: `asvs-reg${n}-${tag}@verify.aarogya`, password, sex: "F" });
    const short = await reg("short-pw-1", 1), common = await reg("Password@1234!", 2), mail = await reg(`asvs-reg3-${tag}`, 3), good = await reg("tamarind monsoon ladder", 4);
    const bodies = await Promise.all([short, common, mail].map((r) => r.text()));
    report("A1: V2.1 a short, a breached, or an email-as-password new password is refused; a passphrase is accepted",
      short.status === 400 && common.status === 400 && mail.status === 400 && [200, 201, 202].includes(good.status) && !bodies.some((b) => /short-pw-1|Password@1234!/.test(b)),
      `${short.status}/${common.status}/${mail.status}/${good.status}`);

    // ── A2 ──
    const salt = randomBytes(16).toString("hex");
    const key = await new Promise<Buffer>((res, rej) => scrypt(PW, salt, 64, (e, k) => (e ? rej(e) : res(k))));
    const legacy = await user("legacy", `${salt}:${key.toString("hex")}`);
    const l = await signIn(legacy.email);
    const after = (await prisma.user.findUniqueOrThrow({ where: { id: legacy.id }, select: { passwordHash: true } })).passwordHash;
    report("A2: V2.4 an old-parameter hash signs in and is replaced with scrypt N=2^15, r=8, p=3", l.r.status === 200 && /^scrypt\$15\$8\$3\$/.test(after), after.slice(0, 14));

    // ── A3 ──
    const a = await user("sessions");
    const phone = await signIn(a.email, PW, "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile Safari/537.36");
    const laptop = await signIn(a.email, PW, "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36");
    const list = (await (await get("/api/account/sessions", laptop.cookie)).json()) as { sessions: { id: string; device: string; current: boolean }[] };
    const other = list.sessions.find((s) => !s.current);
    const noPw = await post("/api/account/sessions", { action: "end", id: other?.id }, laptop.cookie);
    const stranger = await user("stranger");
    const strangerCookie = (await signIn(stranger.email)).cookie;
    const cross = await post("/api/account/sessions", { action: "end", id: other?.id, password: PW }, strangerCookie);
    const phoneBefore = await alive(phone.cookie);
    const ended = await post("/api/account/sessions", { action: "end", id: other?.id, password: PW }, laptop.cookie);
    report("A3: V3.3.4 both sessions listed (this one marked, devices named); ending the other needs the password, ends it at once, and nobody else can",
      list.sessions.length === 2 && list.sessions.filter((s) => s.current).length === 1 && other?.device === "Chrome on Android" && noPw.status === 403 && cross.status === 404 && phoneBefore && ended.status === 200 && !(await alive(phone.cookie)) && (await alive(laptop.cookie)),
      `${list.sessions.length} listed; no password ${noPw.status}; another person ${cross.status}; ended ${ended.status}`);
    const listText = JSON.stringify(list);
    report("A3b: the list holds no token, hash or address", !/tokenHash|[0-9a-f]{64}|10\.231\./.test(listText));

    // ── A4 ──
    const idleUser = await user("idle");
    const idle = await signIn(idleUser.email);
    const freshOk = await alive(idle.cookie);
    await prisma.userSession.updateMany({ where: { userId: idleUser.id }, data: { lastSeenAt: new Date(Date.now() - 31 * 60_000) } });
    const idleOk = await alive(idle.cookie);
    const old = await signIn(idleUser.email);
    await prisma.userSession.updateMany({ where: { userId: idleUser.id, revokedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const oldOk = await alive(old.cookie);
    // A cookie from before: the same signed shape with no session id.
    const legacyPayload = Buffer.from(JSON.stringify({ userId: idleUser.id, role: "PATIENT", exp: Date.now() + 3600_000, ver: 0, iat: Date.now() })).toString("base64url");
    const { createHmac } = await import("node:crypto");
    const legacyCookie = `aarogya_scholar_session=${legacyPayload}.${createHmac("sha256", purposeKey("session")).update(legacyPayload).digest("base64url")}`;
    report("A4: V3.3.2 idle 30 minutes, or past 12 hours, the session no longer works; a cookie with no session id doesn't either",
      freshOk && !idleOk && !oldOk && !(await alive(legacyCookie)), `fresh ${freshOk}, idle ${idleOk}, past 12 h ${oldOk}`);

    // ── A4b ──
    const poll = await signIn(idleUser.email);
    const quiet = new Date(Date.now() - 10 * 60_000);
    await prisma.userSession.updateMany({ where: { userId: idleUser.id, revokedAt: null }, data: { lastSeenAt: quiet } });
    const seenAt = async () => (await prisma.userSession.findFirstOrThrow({ where: { userId: idleUser.id, revokedAt: null }, orderBy: { createdAt: "desc" }, select: { lastSeenAt: true } })).lastSeenAt.getTime();
    const bg = await fetch(`${base}/api/scholar-auth/me`, { headers: { "x-forwarded-for": ip(), cookie: poll.cookie, "x-aarogya-background": "1" } });
    const answered = !!((await bg.json()) as { user?: unknown }).user, afterPoll = await seenAt();
    const used = await alive(poll.cookie), afterUse = await seenAt();
    report("A4b: a screen refreshing itself is answered but is not activity; a request someone made is", answered && afterPoll === quiet.getTime() && used && afterUse > quiet.getTime());

    // ── A5 ──
    const m = await user("mfa");
    const mc = (await signIn(m.email)).cookie;
    const begin = (await (await post("/api/account/mfa", { action: "begin" }, mc)).json()) as { secret: string; otpauthUri: string };
    const secret = base32Decode(begin.secret);
    const codeAt = (offset = 0) => hotp(secret, stepAt(Date.now()) + offset);
    const confirm = await post("/api/account/mfa", { action: "confirm", code: codeAt() });
    const confirmed = await post("/api/account/mfa", { action: "confirm", code: codeAt() }, mc);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: m.id }, select: { mfaTotpSecret: true, mfaEnabledAt: true } });
    const p1 = await signIn(m.email);
    const challenge = cookieOf(p1.r);
    const noSession = p1.body.mfaRequired === true && !/aarogya_scholar_session=/.test(challenge) && !(await alive(challenge));
    const wrong = await post("/api/scholar-auth/mfa", { code: codeAt() === "000000" ? "111111" : "000000" }, challenge);
    // A fresh step: the enrolment code's step is spent.
    await new Promise((r) => setTimeout(r, (30 - (Math.floor(Date.now() / 1000) % 30)) * 1000 + 300));
    const good2 = await post("/api/scholar-auth/mfa", { code: codeAt() }, challenge);
    const sessionCookie = cookieOf(good2);
    const replay = await post("/api/scholar-auth/mfa", { code: codeAt() }, cookieOf((await signIn(m.email)).r));
    const noPwOff = await post("/api/account/mfa", { action: "disable", code: codeAt(1) }, sessionCookie);
    report("A5: V2.7/V2.8 with an authenticator on, the password alone gives no session; a wrong code and a replayed code are refused; the secret is stored encrypted, never as base32",
      confirm.status === 401 && confirmed.status === 200 && !!stored.mfaEnabledAt && !!stored.mfaTotpSecret && !stored.mfaTotpSecret.includes(begin.secret) && noSession && wrong.status === 401 && good2.status === 200 && (await alive(sessionCookie)) && replay.status === 401 && noPwOff.status === 403,
      `confirm unauthenticated ${confirm.status}, confirm ${confirmed.status}; wrong ${wrong.status}; code ${good2.status}; replay ${replay.status}; remove without password ${noPwOff.status}`);
  } finally { child.kill(); }

  // ── A6 ── in-process (the outbox), the same library calls the routes make.
  process.env.EMAIL_PROVIDER = "outbox";
  const { confirmTotpEnrolment, beginTotpEnrolment, disableTotp } = await import("../src/lib/auth/totp");
  const { endOtherSessions } = await import("../src/lib/auth/sessions");
  const { notifyCredentialChange } = await import("../src/lib/auth/credentialNotice");
  const n = await user("notices");
  const sid = randomBytes(32).toString("base64url");
  const h = (x: string) => createHash("sha256").update(x).digest("hex");
  await prisma.userSession.createMany({ data: [{ userId: n.id, tokenHash: h(sid), expiresAt: new Date(Date.now() + 3600_000) }, { userId: n.id, tokenHash: h(`${sid}x`), expiresAt: new Date(Date.now() + 3600_000) }] });
  const b = await beginTotpEnrolment(n.id);
  const sec = base32Decode(b.secret);
  await confirmTotpEnrolment(n.id, hotp(sec, stepAt(Date.now())));
  await disableTotp(n.id, hotp(sec, stepAt(Date.now()) + 1));
  await endOtherSessions(n.id, sid);
  await notifyCredentialChange(n.id, "PASSWORD_CHANGED");
  await notifyCredentialChange(n.id, "PASSWORD_RESET");
  const mails = (await readFile(EMAIL_OUTBOX_FILE, "utf8")).trim().split("\n").map((x) => JSON.parse(x) as { to: string; subject: string; text: string }).filter((x) => x.to === n.email);
  const kinds = ["An authenticator app was added", "authenticator app was removed", "A signed-in session", "password was changed", "password was reset"];
  report("A6: V2.2.3 every change to how one signs in is followed by an email naming it, with no password, code or secret in it",
    kinds.every((k) => mails.some((x) => x.text.includes(k))) && mails.every((x) => !x.text.includes(b.secret) && !x.text.includes(PW) && !/otpauth|token/i.test(x.text)), `${mails.length} emails`);

  await prisma.$disconnect();
  console.log(`\n${pass} passed, ${fail} failed.`);
  process.exit(fail ? 1 : 0);
}

main().catch(async (err) => { console.error(err); await prisma.$disconnect(); process.exit(1); });
