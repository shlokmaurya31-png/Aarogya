import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { cancelLabBooking } from "@/lib/lab/orders";

/** Cancel a booking the lab hasn't confirmed yet. */
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => cancelLabBooking((await patientSession()).userId, (await params).id));
}
