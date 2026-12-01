import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getSession } from "@/lib/auth/session";
import { requireSession, UnauthorizedError } from "@/lib/auth/rbac";
import { verifyPassword } from "@/lib/auth/password";
import { rateLimit } from "@/lib/auth/rateLimit";
import { endOtherSessions, endSession, listSessions } from "@/lib/auth/sessions";

/**
 * RAG Phase 7b (OWASP ASVS V3.3.4): your own sessions. GET lists them (device, signed in, last active, this one);
 * POST ends one ({ action: "end", id, password }) or every other ({ action: "endOthers", password }), after the
 * password is entered again.
 */
async function me() {
  try { await requireSession(); } catch (err) { if (err instanceof UnauthorizedError) return null; throw err; }
  return getSession();
}

export async function GET() {
  const s = await me();
  if (!s) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  return NextResponse.json({ sessions: await listSessions(s.userId, s.sid) });
}

export async function POST(req: NextRequest) {
  const s = await me();
  if (!s?.sid) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  const limit = await rateLimit(`sessions:${s.userId}`, 10, 15 * 60_000);
  if (!limit.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 });
  const body = await req.json().catch(() => null);
  const password = typeof body?.password === "string" ? body.password : "";
  const user = await prisma.user.findUnique({ where: { id: s.userId }, select: { passwordHash: true } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) return NextResponse.json({ error: "Enter your password to end a session." }, { status: 403 });
  if (body?.action === "endOthers") return NextResponse.json({ ended: await endOtherSessions(s.userId, s.sid) });
  if (body?.action === "end" && typeof body.id === "string") {
    return (await endSession(s.userId, body.id)) ? NextResponse.json({ ended: 1 }) : NextResponse.json({ error: "Not found." }, { status: 404 });
  }
  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
