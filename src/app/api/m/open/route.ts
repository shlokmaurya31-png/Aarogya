import { NextRequest } from "next/server";
import { z } from "zod";
import { withApiErrors } from "@/lib/auth/rbac";
import { clientIp } from "@/lib/auth/rateLimit";
import { openMessageLink } from "@/lib/messaging/links";
import { parseBody } from "@/lib/clinic/validate";

/**
 * Messaging (docs/MESSAGING_DESIGN.md §5): a message link is opened by an explicit POST from its page's button, never
 * by a GET (a chat app's link preview fetches the page and must not use up the 3 opens or reveal anything).
 */
const Body = z.object({ token: z.string().min(1).max(100) }).strict();

export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const { token } = parseBody(Body, await req.json().catch(() => null));
    return openMessageLink(token, clientIp(req.headers));
  });
}
