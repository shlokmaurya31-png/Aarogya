import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { myExternalRecords } from "@/lib/abdmHiu/pulls";

/** Records that came through ABDM: labelled with the hospital, read-only. */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => myExternalRecords((await patientSession()).userId));
}
