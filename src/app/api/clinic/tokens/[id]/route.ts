import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { moveToken } from "@/lib/clinic/queue";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => moveToken(await requireClinicStaff("clinic:run"), (await params).id, await req.json().catch(() => null)));
}
