import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { routeToCentre } from "@/lib/lab/centres";

/** POST { centreFacilityId }: collect this accession's samples at one of the lab's centres. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => routeToCentre(await requireLabStaff("lab:run"), (await params).id, await req.json().catch(() => null)));
}
