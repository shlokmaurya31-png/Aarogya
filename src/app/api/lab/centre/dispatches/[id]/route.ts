import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { dispatchList, requireCentreStaff } from "@/lib/lab/centres";

/** GET: one dispatch list, for the box. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => dispatchList((await params).id, { centreFacilityId: (await requireCentreStaff()).centreFacilityId }));
}
