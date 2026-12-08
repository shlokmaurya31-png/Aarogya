import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { addCollectionCentre, labCentres } from "@/lib/lab/centres";

/** GET: the lab's collection centres. POST: the admin adds one (LabCentreAdded). */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => labCentres(await requireLabStaff("lab:run")));
}
export async function POST(req: NextRequest) {
  return withApiErrors(async () => addCollectionCentre(await requireLabStaff("lab:manage"), await req.json().catch(() => null)));
}
