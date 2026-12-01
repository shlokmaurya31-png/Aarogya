import { limitRoute, AI_ROUTE_LIMITS } from "@/lib/auth/routeLimit";
import { NextRequest } from "next/server";
import { requireSession, withApiErrors } from "@/lib/auth/rbac";
import { listInteractions } from "@/lib/rag/interactions";

/** Week 4b — AI interaction metadata for the platform reviewers (never text). */
export async function GET(req: NextRequest) {
  // RAG Phase 7: rate-limited per client address and per user at the door (src/lib/auth/routeLimit.ts).
  const limited = await limitRoute("ai.interactions", AI_ROUTE_LIMITS);
  if (limited) return limited;
  return withApiErrors(async () => {
    const session = await requireSession();
    const sp = new URL(req.url).searchParams;
    return { interactions: await listInteractions({ role: session.role }, { since: sp.get("since") ? new Date(sp.get("since")!) : undefined, outcome: sp.get("outcome") ?? undefined }) };
  });
}
