import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { centreCollect, requireCentreStaff } from "@/lib/lab/centres";

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => centreCollect(await requireCentreStaff(), (await params).id));
}
