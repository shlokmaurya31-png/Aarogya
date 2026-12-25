import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { decidePull } from "@/lib/abdmHiu/pulls";

/** The person approves or declines the consent request (test mode: the consent manager's screen, in the app). */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => decidePull((await patientSession()).userId, (await params).id, await req.json().catch(() => null)));
}
