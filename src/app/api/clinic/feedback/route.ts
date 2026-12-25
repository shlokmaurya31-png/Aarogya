import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { sendFeedback } from "@/lib/clinic/feedback";

/** POST { text, screenshot?, screen? }: feedback from the clinic's staff, to the console's support queue. */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => sendFeedback(await requireClinicStaff("clinic:run"), await req.json().catch(() => null)));
}
