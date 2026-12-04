import { NextRequest, NextResponse } from "next/server";
import { confirmEmailVerification } from "@/lib/auth/emailVerification";
import { createSession } from "@/lib/auth/session";
import { clientIp, rateLimit } from "@/lib/auth/rateLimit";
import { resolveLoginDestination } from "@/lib/auth/roleDestination";

/**
 * Security wave 1: the link in a new account's email. A genuine, unexpired token for a still-pending account confirms
 * the email (once) and signs the owner in; anything else goes to sign-in with a neutral message.
 */
export async function GET(req: NextRequest) {
  const base = new URL(req.url);
  const limit = await rateLimit(`verify-email:ip:${clientIp(req.headers)}`, 30, 15 * 60_000);
  if (!limit.allowed) return NextResponse.redirect(new URL("/login?confirm=wait", base));
  const token = base.searchParams.get("token") ?? "";
  const user = token ? await confirmEmailVerification(token) : null;
  if (!user) return NextResponse.redirect(new URL("/login?confirm=invalid", base));
  await createSession(user.id, user.role);
  return NextResponse.redirect(new URL(resolveLoginDestination(user.role), base));
}
