import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabPathologist } from "@/lib/lab/context";
import { amendLabResult } from "@/lib/lab/results";

/** POST { orderId, value, reason }: the pathologist amends a released result (a new version; the original kept). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => amendLabResult(await requireLabPathologist(), (await params).id, await req.json().catch(() => null)));
}
