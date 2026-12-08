import { NextRequest, NextResponse } from "next/server";
import { appHomeFor } from "@/lib/auth/appHome";
import { MFA_DUE_COOKIE } from "@/lib/auth/mfaReminders";
import { prisma } from "@/lib/db";
import { hashPassword, needsRehash, verifyPassword } from "@/lib/auth/password";
import { replacePasswordHash } from "@/lib/auth/credentials";
import { createSession } from "@/lib/auth/session";
import { switchOn } from "@/lib/platform/switches";
import { clearConsoleSignInFailures, recordConsoleSignInFailure } from "@/lib/platform/signIn";
import { MFA_CHALLENGE_COOKIE, MFA_CHALLENGE_TTL_MS, MFA_ENROL_COOKIE, MFA_ENROL_TTL_MS, mintMfaChallenge } from "@/lib/auth/mfaChallenge";
import { mfaRequirement, startMfaEnrolmentWindow } from "@/lib/auth/mfaPolicy";
import { recordAuditEvent } from "@/lib/auth/audit";
import { appPasskeyCount } from "@/lib/auth/staffPasskeys";
import { WARD_DEVICE_COOKIE, wardDeviceFromCookie, wardFactorEligible } from "@/lib/auth/wardFactor";
import { clientIp, rateLimit, resetRateLimit } from "@/lib/auth/rateLimit";
import { clearSignInFailures, noteSignInFailure, signInLockedFor } from "@/lib/auth/signInLockout";
import { recordFailedSignIn, type SignInFailure } from "@/lib/auth/failedSignIns";
import { isConsoleHost } from "@/lib/platform/host";

// Brute-force bounds. Per-email stops guessing one account's password from
// many IPs; per-IP stops spraying many accounts from one IP. A successful
// login clears that email's counter.
const WINDOW_MS = 15 * 60_000;
const PER_EMAIL = 5;
const PER_IP = 30;

// Compared against when the email is unknown, so a miss costs the same scrypt
// time as a wrong password and response timing does not reveal which emails
// are registered.
let dummyHash: Promise<string> | null = null;
function getDummyHash() {
  dummyHash ??= hashPassword("aarogya-timing-equaliser");
  return dummyHash;
}

function tooMany(retryAfterMs: number) {
  return NextResponse.json(
    { error: "Too many sign-in attempts. Please wait and try again." },
    { status: 429, headers: { "Retry-After": String(Math.ceil(retryAfterMs / 1000)) } }
  );
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";

  if (!email || !password) {
    return NextResponse.json({ error: "Email and password are required." }, { status: 400 });
  }

  // Decision 2b (RAG Phase 8b): every failed sign-in is recorded (never the password, nor an email no account has).
  const onConsoleHost = isConsoleHost(req.headers.get("host"));
  const failed = (reason: SignInFailure, u?: { id: string; platformMember?: unknown } | null) =>
    recordFailedSignIn(req.headers, { surface: onConsoleHost || u?.platformMember ? "CONSOLE" : "APP", reason, userId: u?.id ?? null });
  const ipLimit = await rateLimit(`login:ip:${clientIp(req.headers)}`, PER_IP, WINDOW_MS);
  if (!ipLimit.allowed) { await failed("RATE_LIMITED"); return tooMany(ipLimit.retryAfterMs); }
  // Security wave 1: a growing lock after repeated wrong passwords, for every account type (keyed by email: an unknown
  // email answers the same). Checked before the per-email limit, so Retry-After is the lock's real remaining time, not
  // what is left of that limit's fixed window.
  const lockedFor = await signInLockedFor(email);
  if (lockedFor > 0) { await failed("RATE_LIMITED", await prisma.user.findUnique({ where: { email }, select: { id: true, platformMember: { select: { id: true } } } })); return tooMany(lockedFor); }
  const emailKey = `login:email:${email}`;
  const emailLimit = await rateLimit(emailKey, PER_EMAIL, WINDOW_MS);
  if (!emailLimit.allowed) { await failed("RATE_LIMITED", await prisma.user.findUnique({ where: { email }, select: { id: true, platformMember: { select: { id: true } } } })); return tooMany(emailLimit.retryAfterMs); }

  const user = await prisma.user.findUnique({ where: { email }, omit: { passwordHash: false }, include: { platformMember: { select: { id: true, lockedUntil: true, failedSignIns: true, failedWindowAt: true } } } });
  // Platform console: a console account locks for 30 minutes after 10 failed sign-ins in 30 minutes.
  const member = user?.platformMember;
  if (member?.lockedUntil && member.lockedUntil > new Date()) { await failed("ACCOUNT_LOCKED", user); return NextResponse.json({ error: "Too many failed sign-ins. This account is locked for a while." }, { status: 423 }); }
  const ok = await verifyPassword(password, user?.passwordHash ?? (await getDummyHash()));
  if (!user || !ok) {
    await noteSignInFailure(email, clientIp(req.headers));
    if (member) await recordConsoleSignInFailure(member, user!.id);
    await failed(user ? "WRONG_PASSWORD" : "UNKNOWN_ACCOUNT", user);
    return NextResponse.json({ error: "Invalid email or password." }, { status: 401 });
  }
  if (member?.failedSignIns) await clearConsoleSignInFailures(member.id);

  // Platform console: a locked account, and maintenance mode for every account but the platform team's.
  // Security wave 1: a self-registered account is usable once its owner has opened the emailed link (asked only after
  // the right password, so it tells nothing to anyone else).
  if (user.emailVerificationPending) return NextResponse.json({ code: "EMAIL_NOT_CONFIRMED", error: "Confirm your email first: open the link we sent you." }, { status: 403 });
  if (user.lockedAt) { await failed("ACCOUNT_LOCKED", user); return NextResponse.json({ error: "This account is locked. Contact Aarogya support." }, { status: 423 }); }
  if (user.role !== "AAROGYA_ADMIN" && (await switchOn("MAINTENANCE"))) return NextResponse.json({ error: "Aarogya is under maintenance. Please try again shortly." }, { status: 503 });
  await resetRateLimit(emailKey);
  await clearSignInFailures(email);
  // OWASP ASVS V2.4 (RAG Phase 7b): a hash at older, weaker scrypt parameters is replaced now that the password is known.
  if (needsRehash(user.passwordHash)) await replacePasswordHash(user.id, await hashPassword(password));
  // Security wave 2: on a registered ward tablet (its own credential), a nurse of its facility signs in with their
  // password: the tablet is the second factor, and the session lives on that tablet only.
  const tablet = await wardDeviceFromCookie(req.cookies.get(WARD_DEVICE_COOKIE)?.value);
  if (tablet && (await wardFactorEligible(user, tablet))) {
    await createSession(user.id, user.role, { wardDeviceId: tablet.id });
    await recordAuditEvent("security.session.wardDeviceSignIn", user.id, { deviceId: tablet.id });
    return NextResponse.json({ id: user.id, role: user.role, displayName: user.displayName, email: user.email, secondFactor: "WARD_DEVICE", lockAfterMinutes: 5 });
  }
  // RAG Phase 7b (OWASP ASVS V2.7/V2.8): an account with a second factor gets no session yet: the factor comes next
  // (security wave 2: an authenticator code, a passkey, or a recovery code).
  const passkeys = await appPasskeyCount(user.id);
  if (user.mfaEnabledAt || passkeys > 0) {
    const res = NextResponse.json({ mfaRequired: true, factors: [...(user.mfaEnabledAt ? ["totp"] : []), ...(passkeys ? ["passkey"] : []), "recovery"] });
    res.cookies.set(MFA_CHALLENGE_COOKIE, mintMfaChallenge(user.id), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/api/scholar-auth/mfa", maxAge: MFA_CHALLENGE_TTL_MS / 1000 });
    return res;
  }
  // Decision 2a: a role that must have an authenticator: 14 days from its first sign-in under the rule, then no session
  // until one is set up (an enrolment-only step instead).
  const need = mfaRequirement({ ...user, passkeys });
  if (need.kind === "GRACE" && !user.mfaRequiredSince) await startMfaEnrolmentWindow(user.id);
  if (need.kind === "ENROL_NOW") {
    const res = NextResponse.json({ code: "MFA_ENROLMENT_REQUIRED", error: "Your role needs an authenticator app. Set one up to sign in.", enrolUrl: "/enrol-authenticator" }, { status: 403 });
    res.cookies.set(MFA_ENROL_COOKIE, mintMfaChallenge(user.id, Date.now(), "mfa-enrol"), { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/api/scholar-auth/enrol", maxAge: MFA_ENROL_TTL_MS / 1000 });
    return res;
  }
  await createSession(user.id, user.role);
  const home = await appHomeFor(user.id, user.role);
  const res = NextResponse.json({ id: user.id, role: user.role, displayName: user.displayName, email: user.email, ...(home ? { home } : {}), ...(need.kind === "GRACE" ? { mfaEnrolmentDueBy: need.dueBy.toISOString() } : {}) });
  // Decision 3b: the banner's hint (the due date only; no secret), so pages look the account up only for those who need it.
  if (need.kind === "GRACE") res.cookies.set(MFA_DUE_COOKIE, need.dueBy.toISOString(), { httpOnly: false, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires: need.dueBy });
  else res.cookies.delete(MFA_DUE_COOKIE);
  return res;
}
