import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { recordCriticalCall } from "@/lib/lab/results";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => recordCriticalCall(await requireLabStaff("lab:run"), (await params).id, await req.json().catch(() => null)));
}
