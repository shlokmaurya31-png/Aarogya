import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { startVisit } from "@/lib/clinic/visit";

/** The doctor starts the visit for a token. */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => startVisit(await requireClinicDoctor(), await req.json().catch(() => null)));
}
