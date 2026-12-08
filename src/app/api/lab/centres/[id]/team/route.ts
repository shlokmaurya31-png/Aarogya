import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { addCentreStaff } from "@/lib/lab/centres";

/** POST { email }: the admin puts a member of the lab's team at a centre. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => addCentreStaff(await requireLabStaff("lab:manage"), (await params).id, await req.json().catch(() => null)));
}
