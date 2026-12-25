import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { declineBooking } from "@/lib/lab/orders";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => declineBooking(await requireLabStaff("lab:run"), (await params).id, await req.json().catch(() => null)));
}
