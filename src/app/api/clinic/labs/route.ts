import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { labsForOrdering } from "@/lib/lab/orders";

/** The labs and their offered tests, for the doctor's order form. */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => { await requireClinicDoctor(); return labsForOrdering(); });
}
