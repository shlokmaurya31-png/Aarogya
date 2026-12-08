import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { searchMedicines } from "@/lib/clinic/medicines";

/** Reference data only (NLEM, INN, brands pending pharmacist review). */
export async function GET(req: NextRequest) {
  return withApiErrors(async () => {
    await requireClinicDoctor();
    return searchMedicines(req.nextUrl.searchParams.get("q") ?? "");
  });
}
