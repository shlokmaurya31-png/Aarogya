import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { personSnapshot } from "@/lib/patient/personSnapshot";

/** The home's cards: the caller's own details, vitals and lab trends, timeline, lab bookings, insurance and access log. Takes no id. */
export async function GET() {
  return withApiErrors(async () => personSnapshot((await patientSession()).userId));
}
