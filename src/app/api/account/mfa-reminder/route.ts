import { NextRequest, NextResponse } from "next/server";
import { requireSession, UnauthorizedError } from "@/lib/auth/rbac";
import { dismissMfaReminder } from "@/lib/auth/mfaReminders";

/** Decision 3b: dismiss your own in-app authenticator reminder ({ id }). The banner stays until the app is set up. */
export async function POST(req: NextRequest) {
  let userId: string;
  try { userId = (await requireSession()).userId; } catch (err) { if (err instanceof UnauthorizedError) return NextResponse.json({ error: "Sign in first." }, { status: 401 }); throw err; }
  const body = await req.json().catch(() => null);
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id || !(await dismissMfaReminder(userId, id))) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ dismissed: true });
}
