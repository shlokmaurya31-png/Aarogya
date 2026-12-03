import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { limitCodeTries } from "@/lib/household/codeAttempts";
import { confirmAddMinor } from "@/lib/household/households";

/** POST { code } — parental consent, step 2: the child's profile is created (Week 5b). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ consentId: string }> }) {
  return withApiErrors(async () => {
    const userId = (await patientSession()).userId;
    const { consentId } = await params;
    // Security wave 1: tries limited per person and per code (and each code allows 5 wrong ones).
    await limitCodeTries([`household-code:user:${userId}`, `household-code:child:${consentId}`]);
    return confirmAddMinor(userId, consentId, (await req.json().catch(() => ({})))?.code);
  });
}
