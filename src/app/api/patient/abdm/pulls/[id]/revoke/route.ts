import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { revokePull } from "@/lib/abdmHiu/pulls";

/** Stop further fetches; what was fetched stays the person's until they delete it. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => revokePull((await patientSession()).userId, (await params).id));
}
