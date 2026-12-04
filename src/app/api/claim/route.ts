import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { clientIp } from "@/lib/auth/rateLimit";
import { limitCodeTries } from "@/lib/household/codeAttempts";
import { completeClaim } from "@/lib/household/comingOfAge";

/** POST { claimId, code, email, password } — take over your own profile with the code sent to you or handed over in person (Week 5b). */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const b = await req.json().catch(() => ({}));
    // Security wave 1: tries are limited per address and per claim (and each claim's code allows 5 wrong ones).
    await limitCodeTries([`claim:ip:${clientIp(req.headers)}`, `claim:id:${String(b?.claimId ?? "").slice(0, 64)}`]);
    const out = await completeClaim(String(b?.claimId ?? ""), b?.code, { email: b?.email, password: b?.password });
    return { status: "CLAIMED", lapsedGrants: out.lapsedGrants };
  });
}
