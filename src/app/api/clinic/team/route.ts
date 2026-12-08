import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { addClinicStaff, clinicTeam } from "@/lib/clinic/team";

export async function GET() {
  return withApiErrors(async () => ({ team: await clinicTeam((await requireClinicStaff("clinic:run")).facilityId) }));
}

export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const ctx = await requireClinicStaff("clinic:manage");
    return addClinicStaff({ userId: ctx.session.userId, facilityId: ctx.facilityId, facilityAdmin: ctx.facilityAdmin }, await req.json().catch(() => null));
  });
}
