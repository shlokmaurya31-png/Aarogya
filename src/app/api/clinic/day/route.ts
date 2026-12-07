import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { closeDay, daySummary } from "@/lib/clinic/billing";

export async function GET(req: NextRequest) {
  return withApiErrors(async () => daySummary(await requireClinicStaff("clinic:closing"), req.nextUrl.searchParams.get("day") ?? undefined));
}

export async function POST() {
  return withApiErrors(async () => closeDay(await requireClinicStaff("clinic:closing")));
}
