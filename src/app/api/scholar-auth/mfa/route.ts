import { NextRequest, NextResponse } from "next/server";
import { appHomeFor } from "@/lib/auth/appHome";
import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth/session";
import { clientIp, rateLimit, resetRateLimit } from "@/lib/auth/rateLimit";
import { MFA_CHALLENGE_COOKIE, readMfaChallenge } from "@/lib/auth/mfaChallenge";
import { verifyTotp } from "@/lib/auth/totp";
import { redeemRecoveryCode } from "@/lib/auth/recoveryCodes";
import { appRp, appSignInOptions, PasskeyError, verifyAppSignIn } from "@/lib/auth/staffPasskeys";

/**
 * RAG Phase 7b (OWASP ASVS V2.7/V2.8): the second sign-in step. The challenge cookie (set by /login after a correct
 * password) and a second factor make a session: a current authenticator code, a passkey (security wave 2; { action:
 * "passkey-options" } first) or a one-use recovery code. 5 tries per account and 30 per address in 15 minutes.
 */
export async function POST(req: NextRequest) {
  const ip = await rateLimit(`mfa:ip:${clientIp(req.headers)}`, 30, 15 * 60_000);
  if (!ip.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429, headers: { "Retry-After": String(Math.ceil(ip.retryAfterMs / 1000)) } });
  const userId = readMfaChallenge(req.cookies.get(MFA_CHALLENGE_COOKIE)?.value);
  if (!userId) return NextResponse.json({ error: "Sign in again: the sign-in step has expired." }, { status: 401 });
  const body = await req.json().catch(() => null);
  const rp = appRp(req.headers.get("host"), req.headers.get("x-forwarded-proto"));
  // Security wave 2: the passkey's options (a one-use challenge for this account), before any attempt is counted.
  if (body?.action === "passkey-options") {
    try { return NextResponse.json(await appSignInOptions(userId, rp), { headers: { "Cache-Control": "no-store" } }); }
    catch (err) { if (err instanceof PasskeyError) return NextResponse.json({ error: "No passkey on this account." }, { status: 400 }); throw err; }
  }
  const per = await rateLimit(`mfa:user:${userId}`, 5, 15 * 60_000);
  if (!per.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429, headers: { "Retry-After": String(Math.ceil(per.retryAfterMs / 1000)) } });
  const code = typeof body?.code === "string" ? body.code.replace(/\s+/g, "") : "";
  const ok = body?.passkey ? await verifyAppSignIn(userId, body.passkey, rp)
    : typeof body?.recoveryCode === "string" ? await redeemRecoveryCode(userId, body.recoveryCode)
    : await verifyTotp(userId, code);
  if (!ok) return NextResponse.json({ error: body?.passkey ? "That passkey didn't work. Try again." : body?.recoveryCode ? "That recovery code didn't work." : "That code didn't work. Enter the current code from your authenticator app." }, { status: 401 });
  // A right code clears the account's count, as a right password does: the limit is on wrong codes, not on signing in.
  await resetRateLimit(`mfa:user:${userId}`);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, role: true, displayName: true, email: true } });
  await createSession(user.id, user.role);
  const home = await appHomeFor(user.id, user.role);
  const res = NextResponse.json({ id: user.id, role: user.role, displayName: user.displayName, email: user.email, ...(home ? { home } : {}) });
  res.cookies.delete({ name: MFA_CHALLENGE_COOKIE, path: "/api/scholar-auth/mfa" });
  return res;
}
