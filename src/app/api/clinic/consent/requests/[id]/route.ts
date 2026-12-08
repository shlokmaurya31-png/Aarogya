import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { withdrawRecordRequest } from "@/lib/clinic/consent";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => withdrawRecordRequest(await requireClinicDoctor(), (await params).id));
}
