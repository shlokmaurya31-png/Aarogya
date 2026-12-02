import { NextRequest, NextResponse } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { getSession } from "@/lib/auth/session";
import { rateLimit } from "@/lib/auth/rateLimit";
import { requireNurse } from "@/lib/hospital/offline/actor";
import { issueOfflineVerifier } from "@/lib/hospital/offline/screenLock";

/**
 * Decision 3c — POST { deviceId, password }: after an online password check on a registered ward tablet, what the
 * tablet needs to check this nurse's password offline (a salt, scrypt parameters, the expiry). No hash is returned.
 */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const body = await req.json().catch(() => ({}));
    const nurse = await requireNurse(body?.facilityId);
    const s = await getSession();
    if (!s?.sid) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    const limit = await rateLimit(`ward-verifier:${nurse.userId}`, 10, 15 * 60_000);
    if (!limit.allowed) return NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 });
    const v = await issueOfflineVerifier(nurse, s.sid, body?.deviceId, body?.password);
    if (!v) return NextResponse.json({ error: "That password didn't match." }, { status: 403 });
    return NextResponse.json(v, { headers: { "Cache-Control": "no-store" } });
  });
}
