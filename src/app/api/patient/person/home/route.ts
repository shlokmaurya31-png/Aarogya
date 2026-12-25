import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { personHome } from "@/lib/patient/personHome";

/** Patient experience: the person's home (New for you, Today, their family). */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => personHome((await patientSession()).userId));
}
