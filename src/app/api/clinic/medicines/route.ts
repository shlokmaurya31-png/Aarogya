import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { searchMedicines, usualFor } from "@/lib/clinic/medicines";
import { normalizeMedicineName } from "@/lib/medicines/reference";

/** Reference data (NLEM, INN, brands pending pharmacist review), with the doctor's own usual lines for the hits. */
export async function GET(req: NextRequest) {
  return withApiErrors(async () => {
    const ctx = await requireClinicDoctor();
    const found = await searchMedicines(req.nextUrl.searchParams.get("q") ?? "");
    // The doctor's own last choice for these medicines here (no patient in it).
    const usual = await usualFor(ctx.facilityId, ctx.staffId, found.hits);
    return { ...found, hits: found.hits.map((h) => { const u = usual[normalizeMedicineName(h.inn)]; return u ? { ...h, usual: u } : h; }) };
  });
}
