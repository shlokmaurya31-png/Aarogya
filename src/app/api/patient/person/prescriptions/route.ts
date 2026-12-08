import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { personPrescriptions } from "@/lib/patient/personHome";

/** Every prescription, the person's own or (?memberPersonId) a member's with VIEW and PRESCRIPTIONS. */
export async function GET(req: NextRequest) {
  return withApiErrors(async () => personPrescriptions((await patientSession()).userId, new URL(req.url).searchParams.get("memberPersonId")));
}
