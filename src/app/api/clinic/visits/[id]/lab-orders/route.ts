import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { orderLabTests, visitRequisitions } from "@/lib/lab/orders";

/** GET: this visit's lab orders (results once reported: a logged read). POST: order tests from a named lab. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => visitRequisitions(await requireClinicDoctor(), (await params).id));
}
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => orderLabTests(await requireClinicDoctor(), (await params).id, await req.json().catch(() => null)));
}
