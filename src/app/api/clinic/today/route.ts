import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { todayBoard } from "@/lib/clinic/queue";

export async function GET(_req: NextRequest) {
  return withApiErrors(async () => todayBoard(await requireClinicStaff("clinic:run")));
}
