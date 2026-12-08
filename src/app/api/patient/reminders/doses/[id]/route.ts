import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { markDose } from "@/lib/reminders/reminders";

/** Mark a dose taken or skipped. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => markDose((await patientSession()).userId, (await params).id, await req.json().catch(() => null)));
}
