import { NextRequest } from "next/server";
import { requireFacilityStaff } from "@/lib/auth/hospitalRbac";
import { withApiErrors } from "@/lib/auth/rbac";
import { listMfaResets, requestMfaReset } from "@/lib/auth/mfaReset";

/** Security wave 2 — GET: this facility's second-factor reset requests. POST { userId, reason }: ask for one (a second
 *  hospital admin approves it: [id]). Hospital admins only. */
export async function GET(req: NextRequest) {
  return withApiErrors(async () => {
    const { facilityId } = await requireFacilityStaff("security:mfa:reset", new URL(req.url).searchParams.get("facilityId") ?? undefined);
    return { requests: await listMfaResets(facilityId) };
  });
}

export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const body = await req.json().catch(() => ({}));
    const { session, facilityId } = await requireFacilityStaff("security:mfa:reset", body?.facilityId);
    return requestMfaReset({ userId: session.userId, facilityId }, body);
  });
}
