import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { labCatalogue } from "@/lib/lab/setup";

/** The lab's own tests and prices. */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => labCatalogue((await requireLabStaff("lab:run")).facilityId));
}
