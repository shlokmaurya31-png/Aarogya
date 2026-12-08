import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicStaff } from "@/lib/clinic/context";
import { receiptView } from "@/lib/clinic/billing";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => receiptView(await requireClinicStaff("clinic:closing"), (await params).id));
}
