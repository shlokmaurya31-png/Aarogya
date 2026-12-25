import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { registerWalkIn } from "@/lib/clinic/queue";

export async function POST(req: NextRequest) {
  return withApiErrors(async () => registerWalkIn(await requireClinicStaff("clinic:run"), await req.json().catch(() => null)));
}
