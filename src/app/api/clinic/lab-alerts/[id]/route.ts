import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { markClinicLabAlertRead } from "@/lib/lab/orders";

/** The doctor has seen the alert (opened the visit). */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => markClinicLabAlertRead(await requireClinicDoctor(), (await params).id));
}
