import { NextRequest } from "next/server";
import { withApiErrors, requireSession } from "@/lib/auth/rbac";
import { ownMessagingPreferences, setOwnMessagingPreference } from "@/lib/messaging/preferences";

/** The person's own WhatsApp/SMS choices (docs/MESSAGING_DESIGN.md §3). */
export async function GET() {
  return withApiErrors(async () => ownMessagingPreferences((await requireSession()).userId));
}

export async function PUT(req: NextRequest) {
  return withApiErrors(async () => setOwnMessagingPreference((await requireSession()).userId, await req.json().catch(() => null)));
}
