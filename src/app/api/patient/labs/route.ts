import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { publicLabs } from "@/lib/lab/setup";

/** Labs near a pincode, their offered tests and prices. */
export async function GET(req: NextRequest) {
  return withApiErrors(async () => { await patientSession(); return publicLabs(req.nextUrl.searchParams.get("pincode")); });
}
