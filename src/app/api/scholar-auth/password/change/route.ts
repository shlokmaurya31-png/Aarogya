import { replacePasswordHash } from "@/lib/auth/credentials";
import { stepUpVerified } from "@/lib/auth/authorize/sessionControl";
import { notifyCredentialChange } from "@/lib/auth/credentialNotice";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";
import { requireSession, UnauthorizedError } from "@/lib/auth/rbac";
import { checkNewPassword } from "@/lib/auth/passwordPolicy";
import { invalidateSessionsOnCredentialChange } from "@/lib/auth/authorize/sessionControl";
import { rateLimit } from "@/lib/auth/rateLimit";
import { recordAuditEvent } from "@/lib/auth/audit";

export async function POST(req: NextRequest) {
  let userId: string;
  try {
    userId = (await requireSession()).userId;
  } catch (err) {
    if (err instanceof UnauthorizedError) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    throw err;
  }

  const limit = await rateLimit(`pwchange:${userId}`, 5, 15 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const currentPassword = typeof body?.currentPassword === "string" ? body.currentPassword : "";
  const newPassword = typeof body?.newPassword === "string" ? body.newPassword : "";
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, passwordHash: true, email: true, displayName: true, legalName: true, mfaEnabledAt: true } });
  // OWASP ASVS V2.1 (src/lib/auth/passwordPolicy.ts).
  const weak = checkNewPassword(newPassword, { email: user?.email, names: [user?.displayName, user?.legalName] });
  if (weak) return NextResponse.json({ error: weak }, { status: 400 });
  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
    return NextResponse.json({ error: "Current password is incorrect." }, { status: 400 });
  }

  // Decision 2b: changing one's own sign-in details: with an authenticator on, a fresh code too (not just the session).
  if (user.mfaEnabledAt && !(await stepUpVerified(user.id, body?.code))) {
    return NextResponse.json({ error: "Enter the current code from your authenticator app.", code: "STEP_UP_REQUIRED" }, { status: 403 });
  }
  await replacePasswordHash(user.id, await hashPassword(newPassword));
  // Sign out every other device, then re-issue this device's cookie at the new version.
  await invalidateSessionsOnCredentialChange(user.id);
  // OWASP ASVS V2.2.3 (RAG Phase 7b): the account holder is told.
  await notifyCredentialChange(user.id, "PASSWORD_CHANGED");
  await createSession(user.id, user.role);
  await recordAuditEvent("security.password.changed", user.id);

  return NextResponse.json({ ok: true });
}
