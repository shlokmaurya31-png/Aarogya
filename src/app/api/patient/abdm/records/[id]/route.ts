import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { deleteExternalRecord } from "@/lib/abdmHiu/pulls";

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => deleteExternalRecord((await patientSession()).userId, (await params).id));
}
