import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireSession, UnauthorizedError } from "@/lib/auth/rbac";
import { verifyPassword } from "@/lib/auth/password";
import { rateLimit } from "@/lib/auth/rateLimit";
import { beginTotpEnrolment, confirmTotpEnrolment, disableTotp, TotpError } from "@/lib/auth/totp";

/**
 * RAG Phase 7b (OWASP ASVS V2.7/V2.8): your authenticator app. GET: whether one is on. POST { action: "begin" }: a new
 * secret and its otpauth:// link, shown once; { action: "confirm", code }: turn it on; { action: "disable", password,
 * code }: turn it off. 5 tries per 15 minutes.
 */
async function me() {
  try { return await requireSession(); } catch (err) { if (err instanceof UnauthorizedError) return null; throw err; }
}

export async function GET() {
  const s = await me();
  if (!s) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const u = await prisma.user.findUnique({ where: { id: s.userId }, select: { mfaEnabledAt: true } });
  return NextResponse.json({ enabled: !!u?.mfaEnabledAt, since: u?.mfaEnabledAt?.toISOString() ?? null });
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
    if (body?.action === "confirm") { await confirmTotpEnrolment(s.userId, code); return NextResponse.json({ enabled: true }); }
    if (body?.action === "disable") {
      const u = await prisma.user.findUnique({ where: { id: s.userId }, select: { passwordHash: true } });
      if (!u || !(await verifyPassword(typeof body.password === "string" ? body.password : "", u.passwordHash))) return NextResponse.json({ error: "Enter your password to remove the authenticator app." }, { status: 403 });
      await disableTotp(s.userId, code);
      return NextResponse.json({ enabled: false });
    }
  } catch (err) {
    if (err instanceof TotpError) return NextResponse.json({ error: err.code === "INVALID_CODE" ? "That code didn't work." : err.code === "ALREADY_ENABLED" ? "An authenticator app is already on." : "Start again." }, { status: 400 });
    throw err;
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
