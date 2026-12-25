import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { dueFollowUps } from "@/lib/clinic/followUps";

export async function GET(req: NextRequest) {
  return withApiErrors(async () => ({ followUps: await dueFollowUps(await requireClinicStaff("clinic:run"), req.nextUrl.searchParams.get("range") === "week" ? "week" : "today") }));
}
