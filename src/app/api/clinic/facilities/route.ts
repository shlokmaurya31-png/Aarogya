import { NextRequest } from "next/server";
import { withApiErrors, requirePermission } from "@/lib/auth/rbac";
import { myFacilities, switchActiveFacility } from "@/lib/clinic/team";
import { sessionActiveFacilityId } from "@/lib/clinic/context";

/** The switcher: the places this login works, and the session's active one. */
export async function GET() {
  return withApiErrors(async () => {
    const session = await requirePermission("clinic:run");
    return { facilities: await myFacilities(session.userId), active: await sessionActiveFacilityId() };
  });
}

export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    await requirePermission("clinic:run");
    return switchActiveFacility(await req.json().catch(() => null));
  });
}
