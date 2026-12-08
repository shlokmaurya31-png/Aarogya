import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { clinicPilotState } from "@/lib/clinic/pilotState";

/** GET: is this the demo clinic, and the first-run checklist (null once every step is done). */
export async function GET() {
  return withApiErrors(async () => clinicPilotState(await requireClinicStaff("clinic:run")));
}
