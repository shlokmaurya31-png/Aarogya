import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { setStaffAlert, staffAlertSettings } from "@/lib/clinic/alertPhone";

/** GET — the doctor's own critical-alert phone (masked) and channels. */
export async function GET() {
  return withApiErrors(async () => staffAlertSettings(await requireClinicDoctor()));
}

/** PUT { channel, optedIn } — the doctor's own choice (needs a verified work phone to opt in). */
export async function PUT(req: NextRequest) {
  return withApiErrors(async () => setStaffAlert(await requireClinicDoctor(), await req.json().catch(() => ({}))));
}
