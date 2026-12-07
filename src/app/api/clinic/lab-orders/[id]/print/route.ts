import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { printRequisition } from "@/lib/lab/orders";

/** The printed requisition the patient can carry to the lab. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => printRequisition(await requireClinicDoctor(), (await params).id));
}
