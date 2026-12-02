import { NextRequest, NextResponse } from "next/server";
import { getSessionAllowingLock } from "@/lib/auth/session";
import { clientIp, rateLimit } from "@/lib/auth/rateLimit";
import { unlockWardTablet } from "@/lib/hospital/offline/screenLock";

/**
 * Decision 2c — POST { password } or { code }: unlock the ward tablet's screen-locked session. 5 tries per session
 * and 30 per address in 15 minutes; then the nurse signs in again (or waits).
 */
export async function POST(req: NextRequest) {
  const ip = await rateLimit(`ward-unlock:ip:${clientIp(req.headers)}`, 30, 15 * 60_000);
  if (!ip.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 });
  const s = await getSessionAllowingLock();
  if (!s?.session.sid) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  if (s.state === "LIVE") return NextResponse.json({ unlocked: true });
  const per = await rateLimit(`ward-unlock:${s.session.sid}`, 5, 15 * 60_000);
  if (!per.allowed) return NextResponse.json({ error: "Too many attempts. Sign in again." }, { status: 429 });
  const body = await req.json().catch(() => ({}));
  return (await unlockWardTablet(s.session.userId, s.session.sid, body ?? {}))
    ? NextResponse.json({ unlocked: true })
    : NextResponse.json({ error: "That didn't match. Enter your password (or authenticator code)." }, { status: 403 });
}
