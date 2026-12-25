import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { acceptRequisition } from "@/lib/lab/orders";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => acceptRequisition(await requireLabStaff("lab:run"), (await params).id));
}
