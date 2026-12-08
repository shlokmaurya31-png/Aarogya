import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { centreDispatches, createDispatch, requireCentreStaff } from "@/lib/lab/centres";

/** GET: the centre's recent dispatches. POST { accessionIds }: send collected samples to the lab. */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => centreDispatches(await requireCentreStaff()));
}
export async function POST(req: NextRequest) {
  return withApiErrors(async () => createDispatch(await requireCentreStaff(), await req.json().catch(() => null)));
}
