import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { checkPrescription } from "@/lib/clinic/prescriptions";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => checkPrescription(await requireClinicDoctor(), (await params).id, await req.json().catch(() => null)));
}
