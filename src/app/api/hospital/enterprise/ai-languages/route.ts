import { NextRequest } from "next/server";
import { ForbiddenError, withApiErrors } from "@/lib/auth/rbac";
import { requireActorMemberships } from "@/lib/auth/tenantContext";
import { listLanguageSwitches, setLanguageSwitch } from "@/lib/ai/languages";

/** GET: each app language's AI Q&A switch and its recorded evaluations (platform staff). RAG Phase 7, 3b. */
export async function GET() {
  return withApiErrors(async () => {
    const m = await requireActorMemberships("platform:ai-language:manage");
    if (!m.isPlatformAdmin) throw new ForbiddenError("platform:ai-language:manage");
    return { languages: await listLanguageSwitches() };
  });
}

/** POST { language, enabled, evaluationId?, reason }: switch a language's AI Q&A on (only with an evaluation of it) or off. */
export async function POST(req: NextRequest) {
  return withApiErrors(async () => {
    const m = await requireActorMemberships("platform:ai-language:manage");
    if (!m.isPlatformAdmin) throw new ForbiddenError("platform:ai-language:manage");
    return { switch: await setLanguageSwitch({ userId: m.userId }, await req.json().catch(() => ({}))) };
  });
}
