import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { myLabReport } from "@/lib/lab/orders";

/** The signed report of a reported booking (the person's own, or a family member's with VIEW and LABS). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => myLabReport((await patientSession()).userId, (await params).id, req.nextUrl.searchParams.get("memberPersonId")));
}
