import { NextRequest } from "next/server";
import { BadRequestError, withApiErrors } from "@/lib/auth/rbac";
import { buildAuthorizationActor } from "@/lib/auth/authorize/context";
import { requireAuthorization } from "@/lib/auth/authorize/engine";
import { facilityRecordAccess } from "@/lib/audit/recordAccessReport";

/**
 * Security wave 1 — GET: who read which patient's record at this facility (newest first, ?patientId= to filter), the
 * access alerts, and any platform break-glass on its patients. Metadata only: no clinical content. The same reviewers
 * as the self-access report.
 */
export async function GET(req: NextRequest) {
  return withApiErrors(async () => {
    const q = new URL(req.url).searchParams;
    const actor = await buildAuthorizationActor(q.get("facilityId") ?? undefined);
    await requireAuthorization({ actor, action: "selfaccess.review", resource: { type: "SECURITY", facilityId: actor.facilityId } });
    if (!actor.facilityId) throw new BadRequestError("A facility is required.");
    return facilityRecordAccess(actor.facilityId, { patientId: q.get("patientId") ?? undefined, before: q.get("before") ?? undefined });
  });
}
