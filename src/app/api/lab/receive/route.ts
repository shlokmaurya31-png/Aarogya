import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { requireLabStaff } from "@/lib/lab/context";
import { receiveByCode } from "@/lib/lab/centres";

/** POST { code, via: SCAN | TYPED }: the lab receives a sample by its label (clinic pilot (d)). */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => receiveByCode(await requireLabStaff("lab:run"), await req.json().catch(() => null)));
}
