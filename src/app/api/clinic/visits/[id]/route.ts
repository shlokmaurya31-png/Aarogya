import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { saveVisit, visitView } from "@/lib/clinic/visit";

/** The visit screen (a staff record read: logged). */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => visitView(await requireClinicDoctor(), (await params).id));
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => saveVisit(await requireClinicDoctor(), (await params).id, await req.json().catch(() => null)));
}
