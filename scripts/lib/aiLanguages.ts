/**
 * RAG Phase 7 (3b) — test setup: switch AI Q&A on for the languages a gate or journey asks in, the way platform staff
 * would (a recorded evaluation of each language, then the switch, both audited). The evaluation recorded here is the
 * synthetic mock-provider one (eval/rag, docs/RAG_INDIC_BENCHMARK.md), not a production evaluation; the local verify
 * and e2e databases only. Production defaults stay: every language off but English until platform staff decide.
 */
import { prisma } from "../../src/lib/db";
import { AI_LANGUAGES, aiLanguageEnabled, recordLanguageEvaluation, setLanguageSwitch } from "../../src/lib/ai/languages";

export async function enableAiLanguagesForTests(languages: readonly string[] = AI_LANGUAGES): Promise<void> {
  const platform = await prisma.user.findFirst({ where: { role: "AAROGYA_ADMIN" }, select: { id: true } });
  if (!platform) throw new Error("No platform admin in the seed to record the test evaluation.");
  for (const language of languages) {
    if (language === "en" || (await aiLanguageEnabled(language))) continue;
    const e = await recordLanguageEvaluation({ userId: platform.id }, {
      language, link: "eval/rag (synthetic data, mock providers; test setup only)", summary: { kind: "test-setup", note: "not a production evaluation" },
    });
    await setLanguageSwitch({ userId: platform.id }, { language, enabled: true, evaluationId: e.id, reason: "Test setup (synthetic, mock providers)." });
  }
}
