import { NextRequest, NextResponse } from "next/server";
import { UnauthorizedError, withApiErrors } from "@/lib/auth/rbac";
import { getSession } from "@/lib/auth/session";
import { rateLimit } from "@/lib/auth/rateLimit";
import { requireNurse } from "@/lib/hospital/offline/actor";
import { issueOfflineVerifier } from "@/lib/hospital/offline/screenLock";
import { recordFailedSignIn } from "@/lib/auth/failedSignIns";

/**
 * Decision 3c — POST { deviceId, password }: after an online password check on a registered ward tablet, what the
 * tablet needs to check this nurse's password offline (a salt, scrypt parameters, the expiry). No hash is returned.
 * (withApiErrors sends whatever it's given as a 200 body, so a refusal is thrown or set aside, never returned.)
 */
export async function POST(req: NextRequest) {
  let refused: NextResponse | null = null;
  const res = await withApiErrors(async () => {
    const body = await req.json().catch(() => ({}));
    const nurse = await requireNurse(body?.facilityId);
    const s = await getSession();
    if (!s?.sid) throw new UnauthorizedError();
    const limit = await rateLimit(`ward-verifier:${nurse.userId}`, 10, 15 * 60_000);
    if (!limit.allowed) { refused = NextResponse.json({ error: "Too many attempts. Please wait and try again." }, { status: 429 }); return null; }
    const v = await issueOfflineVerifier(nurse, s.sid, body?.deviceId, body?.password);
    if (!v) {
      await recordFailedSignIn(req.headers, { surface: "WARD", reason: "WRONG_PASSWORD", userId: nurse.userId });
      refused = NextResponse.json({ error: "That password didn't match." }, { status: 403 }); return null;
    }
    return v;
  });
  if (refused) return refused;
  res.headers.set("Cache-Control", "no-store");
  return res;
}
