import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { labDashboard } from "@/lib/lab/results";

export async function GET(_req: NextRequest) {
  return withApiErrors(async () => labDashboard(await requireLabStaff("lab:manage")));
}
