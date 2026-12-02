import { NextRequest, NextResponse } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { getSession } from "@/lib/auth/session";
import { requireNurse } from "@/lib/hospital/offline/actor";
import { bindWardDevice } from "@/lib/hospital/offline/screenLock";

/** Decision 2c — POST { deviceId }: bind this nurse's session to the registered ward tablet (5-minute screen lock). */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const body = await req.json().catch(() => ({}));
    const nurse = await requireNurse(body?.facilityId);
    const s = await getSession();
    if (!s?.sid) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
    return bindWardDevice(nurse, s.sid, body?.deviceId);
  });
}
