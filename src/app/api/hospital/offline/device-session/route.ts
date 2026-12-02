import { NextRequest } from "next/server";
import { UnauthorizedError, withApiErrors } from "@/lib/auth/rbac";
import { getSession } from "@/lib/auth/session";
import { requireNurse } from "@/lib/hospital/offline/actor";
import { bindWardDevice } from "@/lib/hospital/offline/screenLock";

/** Decision 2c — POST { deviceId }: bind this nurse's session to the registered ward tablet (5-minute screen lock). */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const body = await req.json().catch(() => ({}));
    const nurse = await requireNurse(body?.facilityId);
    const s = await getSession();
    // Thrown, not returned: withApiErrors would send a returned response as a 200 body.
    if (!s?.sid) throw new UnauthorizedError();
    return bindWardDevice(nurse, s.sid, body?.deviceId);
  });
}
