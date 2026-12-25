import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { centreQueue, requireCentreStaff } from "@/lib/lab/centres";

/** GET: what the lab routed to this collection centre, not yet dispatched. */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => centreQueue(await requireCentreStaff()));
}
