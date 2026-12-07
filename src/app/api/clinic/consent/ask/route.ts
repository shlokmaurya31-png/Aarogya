import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireClinicDoctor } from "@/lib/clinic/context";
import { askForRecord } from "@/lib/clinic/consent";

export async function POST(req: NextRequest) {
  return withApiErrors(async () => askForRecord(await requireClinicDoctor(), await req.json().catch(() => null)));
}
