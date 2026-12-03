import { NextRequest } from "next/server";
import { requireFacilityStaff } from "@/lib/auth/hospitalRbac";
import { withApiErrors } from "@/lib/auth/rbac";
import { facilityAiStatus, setFacilityAiSwitch } from "@/lib/ai/facilitySwitch";

/**
 * RAG Phase 8b, decision 2d — the facility's AI switch. GET: its state. POST { enabled, reason }: off at once; on only
 * while the platform-wide switch is on. The hospital admin, for their own facility (ai:facility:switch).
 */
export async function GET() {
  return withApiErrors(async () => {
    const { facilityId } = await requireFacilityStaff("ai:facility:switch");
    return facilityAiStatus(facilityId);
  });
}

export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const body = await req.json().catch(() => ({}));
    const { session, facilityId } = await requireFacilityStaff("ai:facility:switch", body?.facilityId);
    return setFacilityAiSwitch({ userId: session.userId, facilityId }, body ?? {});
  });
}
