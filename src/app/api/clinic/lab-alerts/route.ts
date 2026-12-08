import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { clinicLabAlerts } from "@/lib/lab/orders";

/** The doctor's unread critical lab alerts at the active clinic (no values; a link to the visit). */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => clinicLabAlerts(await requireClinicDoctor()));
}
