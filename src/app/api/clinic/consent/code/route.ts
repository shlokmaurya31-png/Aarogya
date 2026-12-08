import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { enterRecordCode } from "@/lib/clinic/consent";

export async function POST(req: NextRequest) {
  return withApiErrors(async () => enterRecordCode(await requireClinicDoctor(), await req.json().catch(() => null)));
}
