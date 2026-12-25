import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { incomingDispatches } from "@/lib/lab/centres";

/** GET: dispatches on their way from the lab's centres, with their lists. */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => incomingDispatches(await requireLabStaff("lab:run")));
}
