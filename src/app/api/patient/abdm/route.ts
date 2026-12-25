import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { abdmHospitals, myPulls, startPull } from "@/lib/abdmHiu/pulls";

/** GET: the hospitals one can ask, and the person's requests. POST: ask a hospital for records (ABHA address only). */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => ({ ...abdmHospitals(), ...(await myPulls((await patientSession()).userId)) }));
}
export async function POST(req: NextRequest) {
  return withApiErrors(async () => startPull((await patientSession()).userId, await req.json().catch(() => null)));
}
