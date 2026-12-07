import { NextRequest } from "next/server";
import { withApiErrors, requirePermission } from "@/lib/auth/rbac";
import { setUpClinic } from "@/lib/clinic/setup";

/** Clinic first: a verified doctor sets up a clinic (docs/CLINIC_DESIGN.md §2). Zod-validated in the service. */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const session = await requirePermission("clinic:manage");
    return setUpClinic(session.userId, await req.json().catch(() => null));
  });
}
