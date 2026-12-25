import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { labWorklist } from "@/lib/lab/results";

/** Open accessions, critical calls due first. */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => labWorklist(await requireLabStaff("lab:run")));
}
