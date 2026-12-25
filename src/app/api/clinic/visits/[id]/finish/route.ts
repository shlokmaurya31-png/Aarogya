import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { finishVisit } from "@/lib/clinic/visit";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => finishVisit(await requireClinicDoctor(), (await params).id, await req.json().catch(() => null)));
}
