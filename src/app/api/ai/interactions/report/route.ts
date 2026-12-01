import { limitRoute, AI_ROUTE_LIMITS } from "@/lib/auth/routeLimit";
import { NextRequest } from "next/server";
import { requireSession, withApiErrors } from "@/lib/auth/rbac";
import { monthlyReviewReport } from "@/lib/rag/interactions";

/** Week 4b — the monthly review report: every reviewer read, and the month's outcomes by mode. */
export async function GET(req: NextRequest) {
  // RAG Phase 7: rate-limited per client address and per user at the door (src/lib/auth/routeLimit.ts).
  const limited = await limitRoute("ai.interactions.report", AI_ROUTE_LIMITS);
  if (limited) return limited;
  return withApiErrors(async () => {
    const session = await requireSession();
    return monthlyReviewReport({ role: session.role }, new URL(req.url).searchParams.get("month") ?? "");
  });
}
