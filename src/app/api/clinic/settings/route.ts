import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { clinicSettings, updateClinicSettings } from "@/lib/clinic/setup";

export async function GET() {
  return withApiErrors(async () => clinicSettings((await requireClinicStaff("clinic:run")).facilityId));
}

export async function PATCH(req: NextRequest) {
  return withApiErrors(async () => {
    const ctx = await requireClinicStaff("clinic:manage");
    return updateClinicSettings({ userId: ctx.session.userId, facilityId: ctx.facilityId, facilityAdmin: ctx.facilityAdmin }, await req.json().catch(() => null));
  });
}
