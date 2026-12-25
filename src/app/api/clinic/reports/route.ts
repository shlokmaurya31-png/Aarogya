import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { clinicReport } from "@/lib/clinic/billing";

export async function GET(_req: NextRequest) {
  return withApiErrors(async () => clinicReport(await requireClinicStaff("clinic:closing")));
}
