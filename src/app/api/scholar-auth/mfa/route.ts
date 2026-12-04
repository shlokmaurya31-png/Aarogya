import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth/session";
import { clientIp, rateLimit, resetRateLimit } from "@/lib/auth/rateLimit";
import { MFA_CHALLENGE_COOKIE, readMfaChallenge } from "@/lib/auth/mfaChallenge";
import { verifyTotp } from "@/lib/auth/totp";

/**
 * RAG Phase 7b (OWASP ASVS V2.7/V2.8): the second sign-in step. The challenge cookie (set by /login after a correct
 * password) and a current authenticator code make a session; 5 tries per account and 30 per address in 15 minutes.
 */
export async function POST(req: NextRequest) {
  const ip = await rateLimit(`mfa:ip:${clientIp(req.headers)}`, 30, 15 * 60_000);
  if (!ip.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429, headers: { "Retry-After": String(Math.ceil(ip.retryAfterMs / 1000)) } });
  const userId = readMfaChallenge(req.cookies.get(MFA_CHALLENGE_COOKIE)?.value);
  if (!userId) return NextResponse.json({ error: "Sign in again: the sign-in step has expired." }, { status: 401 });
  const per = await rateLimit(`mfa:user:${userId}`, 5, 15 * 60_000);
  if (!per.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429, headers: { "Retry-After": String(Math.ceil(per.retryAfterMs / 1000)) } });
  const body = await req.json().catch(() => null);
  const code = typeof body?.code === "string" ? body.code.replace(/\s+/g, "") : "";
  if (!(await verifyTotp(userId, code))) return NextResponse.json({ error: "That code didn't work. Enter the current code from your authenticator app." }, { status: 401 });
  // A right code clears the account's count, as a right password does: the limit is on wrong codes, not on signing in.
  await resetRateLimit(`mfa:user:${userId}`);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, role: true, displayName: true, email: true } });
  await createSession(user.id, user.role);
  const res = NextResponse.json({ id: user.id, role: user.role, displayName: user.displayName, email: user.email });
  res.cookies.delete({ name: MFA_CHALLENGE_COOKIE, path: "/api/scholar-auth/mfa" });
  return res;
}
