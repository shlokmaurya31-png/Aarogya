import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createSession } from "@/lib/auth/session";
import { clientIp, rateLimit } from "@/lib/auth/rateLimit";
import { MFA_ENROL_COOKIE, readMfaChallenge } from "@/lib/auth/mfaChallenge";
import { beginTotpEnrolment, confirmTotpEnrolment, TotpError } from "@/lib/auth/totp";

/**
 * Decision 2a: the enrolment step for a role that must have an authenticator, past its 14-day window. Only with the
 * enrolment challenge (set at sign-in): { action: "begin" } gives the setup key once; { action: "confirm", code } turns
 * the app on and signs in. 10 tries per account and 30 per address in 15 minutes.
 */
export async function POST(req: NextRequest) {
  const ip = await rateLimit(`enrol:ip:${clientIp(req.headers)}`, 30, 15 * 60_000);
  if (!ip.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 });
  const userId = readMfaChallenge(req.cookies.get(MFA_ENROL_COOKIE)?.value, Date.now(), "mfa-enrol");
  if (!userId) return NextResponse.json({ error: "Sign in again to set up your authenticator app." }, { status: 401 });
  const per = await rateLimit(`enrol:user:${userId}`, 10, 15 * 60_000);
  if (!per.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 });
  const body = await req.json().catch(() => null);
  try {
    if (body?.action === "begin") return NextResponse.json(await beginTotpEnrolment(userId), { headers: { "Cache-Control": "no-store" } });
    if (body?.action === "confirm") {
      await confirmTotpEnrolment(userId, typeof body.code === "string" ? body.code.replace(/\s+/g, "") : "");
      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, role: true, displayName: true, email: true } });
      await createSession(user.id, user.role);
      const res = NextResponse.json({ id: user.id, role: user.role, displayName: user.displayName, email: user.email });
      res.cookies.delete({ name: MFA_ENROL_COOKIE, path: "/api/scholar-auth/enrol" });
      return res;
    }
  } catch (err) {
    if (err instanceof TotpError) return NextResponse.json({ error: err.code === "INVALID_CODE" ? "That code didn't work. Enter the current code from the app." : "Start again." }, { status: 400 });
    throw err;
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
