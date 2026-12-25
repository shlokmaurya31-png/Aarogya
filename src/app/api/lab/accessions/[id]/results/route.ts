import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { enterLabResults } from "@/lib/lab/results";

/** The technician enters values; flags come only from the lab's own ranges. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => enterLabResults(await requireLabStaff("lab:run"), (await params).id, await req.json().catch(() => null)));
}
