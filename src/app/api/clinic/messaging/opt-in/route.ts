import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { startMessagingOptIn } from "@/lib/clinic/consent";

/** A code to the patient's phone first; their spoken "yes" is recorded only after it's read back. */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => startMessagingOptIn(await requireClinicStaff("clinic:run"), await req.json().catch(() => null)));
}
