import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { changeFollowUp } from "@/lib/clinic/followUps";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => changeFollowUp(await requireClinicStaff("clinic:run"), (await params).id, await req.json().catch(() => null)));
}
