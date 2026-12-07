import { NextRequest } from "next/server";
import { withApiErrors, requirePermission } from "@/lib/auth/rbac";
import { setUpLab } from "@/lib/lab/setup";

/** Labs: a verified doctor (the pathologist) sets up a lab (docs/LAB_DESIGN.md §1). Zod-validated in the service. */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => setUpLab((await requirePermission("lab:manage")).userId, await req.json().catch(() => null)));
}
