import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { changeReminder, stopReminder } from "@/lib/reminders/reminders";

/** PATCH: change the times. DELETE: turn it off, at once. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => changeReminder((await patientSession()).userId, (await params).id, await req.json().catch(() => null)));
}
export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return withApiErrors(async () => stopReminder((await patientSession()).userId, (await params).id));
}
