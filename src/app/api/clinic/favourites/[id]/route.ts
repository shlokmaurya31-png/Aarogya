import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { removeFavourite } from "@/lib/clinic/prescriptions";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => removeFavourite(await requireClinicDoctor(), (await params).id));
}
