import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { removeClinicStaff } from "@/lib/clinic/team";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => {
    const ctx = await requireClinicStaff("clinic:manage");
    return removeClinicStaff({ userId: ctx.session.userId, facilityId: ctx.facilityId, facilityAdmin: ctx.facilityAdmin }, (await params).id);
  });
}
