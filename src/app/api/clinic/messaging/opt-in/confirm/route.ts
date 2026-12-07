import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { confirmMessagingOptIn } from "@/lib/clinic/consent";

export async function POST(req: NextRequest) {
  return withApiErrors(async () => confirmMessagingOptIn(await requireClinicStaff("clinic:run"), await req.json().catch(() => null)));
}
