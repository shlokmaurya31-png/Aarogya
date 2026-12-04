import { NextRequest } from "next/server";
import { requireFacilityStaff } from "@/lib/auth/hospitalRbac";
import { BadRequestError, withApiErrors } from "@/lib/auth/rbac";
import { decideMfaReset } from "@/lib/auth/mfaReset";

/** Security wave 2 — POST { decision: "approve" | "refuse" }: a second hospital admin decides a reset request. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => {
    const body = await req.json().catch(() => ({}));
    const { session, facilityId } = await requireFacilityStaff("security:mfa:reset", body?.facilityId);
    if (body?.decision !== "approve" && body?.decision !== "refuse") throw new BadRequestError("decision must be approve or refuse.");
    return decideMfaReset({ userId: session.userId, facilityId }, (await params).id, body.decision);
  });
}
