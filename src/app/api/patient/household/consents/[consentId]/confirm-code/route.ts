import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { limitCodeTries } from "@/lib/household/codeAttempts";
import { confirmOwnCode } from "@/lib/household/dependentConsent";

/** POST { code } — the code the dependent adult gave you (Week 5b). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ consentId: string }> }) {
  return withApiErrors(async () => {
    const userId = (await patientSession()).userId;
    const { consentId } = await params;
    // Security wave 1: tries limited per person and per code (and each code allows 5 wrong ones).
    await limitCodeTries([`household-code:user:${userId}`, `household-code:consent:${consentId}`]);
    return confirmOwnCode(userId, consentId, (await req.json().catch(() => ({})))?.code);
  });
}
