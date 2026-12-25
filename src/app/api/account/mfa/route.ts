import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSession, UnauthorizedError } from "@/lib/auth/rbac";
import { verifyPassword } from "@/lib/auth/password";
import { rateLimit } from "@/lib/auth/rateLimit";
import { beginTotpEnrolment, confirmTotpEnrolment, disableTotp, TotpError, verifyTotp } from "@/lib/auth/totp";
import { issueRecoveryCodes, recoveryCodesIfNone, remainingRecoveryCodes } from "@/lib/auth/recoveryCodes";
import { appRegistrationOptions, appRp, finishAppRegistration, listAppPasskeys, PasskeyError, revokeAppPasskey } from "@/lib/auth/staffPasskeys";
import { sessionAuthAgeMs } from "@/lib/auth/session";

/**
 * RAG Phase 7b (OWASP ASVS V2.7/V2.8): your authenticator app. GET: whether one is on. POST { action: "begin" }: a new
 * secret and its otpauth:// link, shown once; { action: "confirm", code }: turn it on; { action: "disable", password,
 * code }: turn it off. 5 tries per 15 minutes.
 *
 * Security wave 2: confirming returns recovery codes once (if the account has none); { action: "recovery-codes", code? }
 * issues a new set; passkeys: "passkey-options", "passkey-finish", "passkey-revoke". Changing a factor needs a current
 * authenticator code when the app is on, or a sign-in within the last 10 minutes otherwise.
 */
async function me() {
  try { return await requireSession(); } catch (err) { if (err instanceof UnauthorizedError) return null; throw err; }
}

export async function GET() {
  const s = await me();
  if (!s) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const u = await prisma.user.findUnique({ where: { id: s.userId }, select: { mfaEnabledAt: true } });
  return NextResponse.json({ enabled: !!u?.mfaEnabledAt, since: u?.mfaEnabledAt?.toISOString() ?? null, passkeys: await listAppPasskeys(s.userId), recoveryCodesLeft: await remainingRecoveryCodes(s.userId) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  const s = await me();
  if (!s) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const limit = await rateLimit(`mfa-manage:${s.userId}`, 5, 15 * 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 });
  const body = await req.json().catch(() => null);
  const code = typeof body?.code === "string" ? body.code.replace(/\s+/g, "") : "";
  try {
    if (body?.action === "begin") return NextResponse.json(await beginTotpEnrolment(s.userId), { headers: { "Cache-Control": "no-store" } });
    if (body?.action === "confirm") { await confirmTotpEnrolment(s.userId, code); return NextResponse.json({ enabled: true, recoveryCodes: await recoveryCodesIfNone(s.userId) }, { headers: { "Cache-Control": "no-store" } }); }
    if (["recovery-codes", "passkey-options", "passkey-revoke"].includes(body?.action)) {
      // A fresh factor for a change: the authenticator's current code when the app is on; else a recent sign-in.
      const u = await prisma.user.findUnique({ where: { id: s.userId }, select: { mfaEnabledAt: true } });
      const fresh = u?.mfaEnabledAt ? await verifyTotp(s.userId, code) : (sessionAuthAgeMs(s) ?? Infinity) < 10 * 60_000;
      if (!fresh) return NextResponse.json({ error: u?.mfaEnabledAt ? "Enter the current code from your authenticator app." : "Sign in again to change this.", code: "REAUTH" }, { status: 403 });
      if (body.action === "recovery-codes") return NextResponse.json({ recoveryCodes: await issueRecoveryCodes(s.userId) }, { headers: { "Cache-Control": "no-store" } });
      if (body.action === "passkey-revoke") return NextResponse.json({ revoked: await revokeAppPasskey(s.userId, String(body.id ?? "")) });
      const me = await prisma.user.findUniqueOrThrow({ where: { id: s.userId }, select: { id: true, email: true, displayName: true } });
      return NextResponse.json(await appRegistrationOptions(me, appRp(req.headers.get("host"), req.headers.get("x-forwarded-proto"))), { headers: { "Cache-Control": "no-store" } });
    }
    if (body?.action === "passkey-finish") {
      const k = await finishAppRegistration(s.userId, body, appRp(req.headers.get("host"), req.headers.get("x-forwarded-proto")));
      return NextResponse.json({ passkey: k, recoveryCodes: await recoveryCodesIfNone(s.userId) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (body?.action === "disable") {
      const u = await prisma.user.findUnique({ where: { id: s.userId }, select: { passwordHash: true } });
      if (!u || !(await verifyPassword(typeof body.password === "string" ? body.password : "", u.passwordHash))) return NextResponse.json({ error: "Enter your password to remove the authenticator app." }, { status: 403 });
      await disableTotp(s.userId, code);
      return NextResponse.json({ enabled: false });
    }
  } catch (err) {
    if (err instanceof PasskeyError) return NextResponse.json({ error: "That passkey couldn't be added. Try again.", code: err.code }, { status: 400 });
    if (err instanceof TotpError) return NextResponse.json({ error: err.code === "INVALID_CODE" ? "That code didn't work." : err.code === "ALREADY_ENABLED" ? "An authenticator app is already on." : "Start again.", code: err.code }, { status: 400 });
    throw err;
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
