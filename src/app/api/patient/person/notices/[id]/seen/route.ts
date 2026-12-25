import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { markNoticeSeen } from "@/lib/patient/personHome";

/** A "New for you" card was opened: it clears. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => markNoticeSeen((await patientSession()).userId, (await params).id));
}
