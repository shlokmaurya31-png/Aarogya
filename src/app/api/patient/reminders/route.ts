import { NextRequest } from "next/server";
import { withApiErrors } from "@/lib/auth/rbac";
import { patientSession } from "@/lib/household/routeAuth";
import { createReminder, myReminders } from "@/lib/reminders/reminders";

/** GET: the reminders this person receives, with today's doses. POST: turn one on (opt-in, per medicine). */
export async function GET(_req: NextRequest) {
  return withApiErrors(async () => myReminders((await patientSession()).userId));
}
export async function POST(req: NextRequest) {
  return withApiErrors(async () => createReminder((await patientSession()).userId, await req.json().catch(() => null)));
}
