import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { deskOptOut } from "@/lib/messaging/preferences";

export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const ctx = await requireClinicStaff("clinic:run");
    return deskOptOut({ userId: ctx.session.userId, facilityId: ctx.facilityId }, await req.json().catch(() => null));
  });
}
