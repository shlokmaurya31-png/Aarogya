import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { findClinicPatients } from "@/lib/clinic/queue";

/** The clinic's own patients by phone, name or UHID. */
export async function GET(req: NextRequest) {
  return withApiErrors(async () => findClinicPatients(await requireClinicStaff("clinic:run"), req.nextUrl.searchParams.get("q") ?? ""));
}
