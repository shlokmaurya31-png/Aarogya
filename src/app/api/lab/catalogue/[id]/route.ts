import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { updateLabTest } from "@/lib/lab/setup";

/** The admin sets a test's price or turns it off (LabCatalogueChanged). */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => updateLabTest(await requireLabStaff("lab:manage"), (await params).id, await req.json().catch(() => null)));
}
