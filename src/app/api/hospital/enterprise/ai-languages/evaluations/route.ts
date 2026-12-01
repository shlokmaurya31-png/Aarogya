import { NextRequest } from "next/server";
import { ForbiddenError, withApiErrors } from "@/lib/auth/rbac";
import { requireActorMemberships } from "@/lib/auth/tenantContext";
import { recordLanguageEvaluation } from "@/lib/ai/languages";

/** POST { language, link, summary }: record an evaluation of one language's AI Q&A (platform staff). RAG Phase 7, 3b. */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const m = await requireActorMemberships("platform:ai-language:manage");
    if (!m.isPlatformAdmin) throw new ForbiddenError("platform:ai-language:manage");
    const e = await recordLanguageEvaluation({ userId: m.userId }, await req.json().catch(() => ({})));
    return { evaluation: { id: e.id, language: e.language, link: e.link, recordedAt: e.recordedAt } };
  });
}
