/**
 * RAG Phase 7, decision 3b — per-language AI Q&A switches.
 *
 * A platform setting per app language: every language off by default except English. While a language is off, AI Q&A
 * in that language answers, in that language, that AI answers aren't available in it yet, and offers English
 * (ask.ts, knowledgeAsk.ts). Records, uploads, translations and everything else keep working in every language.
 *
 * A language may be switched on only with a recorded evaluation of that language (AiLanguageEvaluation: its link and
 * headline figures); both are platform-staff actions, emitted as events in the same transaction and audited.
 */
import { prisma } from "@/lib/db";
import { emitDomainEvent } from "@/lib/events/emit";
import { recordAuditEvent } from "@/lib/auth/audit";
import { BadRequestError, ConflictError, NotFoundError } from "@/lib/auth/rbac";

export const AI_LANGUAGES = ["en", "hi", "mr", "bn", "ta", "te", "kn", "ml", "gu", "or", "ur"] as const;
export type AiLanguage = (typeof AI_LANGUAGES)[number];
const isLanguage = (x: unknown): x is AiLanguage => typeof x === "string" && (AI_LANGUAGES as readonly string[]).includes(x);

/** The scripts of the app's languages (Devanagari is Hindi's unless the request says Marathi). */
const SCRIPTS: [RegExp, AiLanguage][] = [
  [/[ঀ-৿]/u, "bn"], [/[஀-௿]/u, "ta"], [/[ఀ-౿]/u, "te"], [/[ಀ-೿]/u, "kn"], [/[ഀ-ൿ]/u, "ml"],
  [/[઀-૿]/u, "gu"], [/[଀-୿]/u, "or"], [/[؀-ۿ]/u, "ur"], [/[ऀ-ॿ]/u, "hi"],
];

/**
 * The language of an AI request: the answer language asked for, if not English; otherwise the script the question is
 * written in (a Hindi question asking for an English answer is still AI Q&A in Hindi); otherwise English.
 */
export function languageOfAsk(answerLanguage: string | undefined, question?: string | null): AiLanguage {
  if (isLanguage(answerLanguage) && answerLanguage !== "en") return answerLanguage;
  for (const [re, lang] of SCRIPTS) if (question && re.test(question)) return lang;
  return "en";
}

/** Whether AI Q&A is switched on for a language (no row: English on, every other language off). */
export async function aiLanguageEnabled(language: string): Promise<boolean> {
  const row = await prisma.aiLanguageSwitch.findUnique({ where: { language }, select: { enabled: true } });
  return row ? row.enabled : language === "en";
}

export async function listLanguageSwitches() {
  const [rows, evals] = await Promise.all([
    prisma.aiLanguageSwitch.findMany({ include: { evaluation: { select: { id: true, link: true, recordedAt: true } } } }),
    prisma.aiLanguageEvaluation.findMany({ orderBy: { recordedAt: "desc" }, select: { id: true, language: true, link: true, summary: true, recordedAt: true } }),
  ]);
  return AI_LANGUAGES.map((language) => {
    const row = rows.find((r) => r.language === language);
    return {
      language, enabled: row ? row.enabled : language === "en", evaluation: row?.evaluation ?? null,
      changedAt: row?.changedAt ?? null, evaluations: evals.filter((e) => e.language === language),
    };
  });
}

/** Platform staff record an evaluation of one language (its report's link and headline figures; no text). */
export async function recordLanguageEvaluation(platform: { userId: string }, body: { language?: unknown; link?: unknown; summary?: unknown }) {
  if (!isLanguage(body.language)) throw new BadRequestError(`language must be one of ${AI_LANGUAGES.join(", ")}.`);
  const link = typeof body.link === "string" ? body.link.trim().slice(0, 500) : "";
  if (!link) throw new BadRequestError("The evaluation's link (where its report is kept) is required.");
  const summary = body.summary && typeof body.summary === "object" && !Array.isArray(body.summary) ? body.summary : null;
  if (!summary) throw new BadRequestError("The evaluation's headline figures are required.");
  const language = body.language;
  const e = await prisma.$transaction(async (tx) => {
    const e = await tx.aiLanguageEvaluation.create({ data: { language, link, summary: summary as object, recordedByUserId: platform.userId } });
    await emitDomainEvent(tx, { type: "AiLanguageEvaluationRecorded", aggregateId: language, actorUserId: platform.userId, payload: { evaluationId: e.id, language } });
    return e;
  });
  await recordAuditEvent("platform.ai-language.evaluation-recorded", platform.userId, { evaluationId: e.id, language, link });
  return e;
}

/** Platform staff switch a language's AI Q&A on (only with an evaluation of that language) or off (with a reason). */
export async function setLanguageSwitch(platform: { userId: string }, body: { language?: unknown; enabled?: unknown; evaluationId?: unknown; reason?: unknown }) {
  if (!isLanguage(body.language)) throw new BadRequestError(`language must be one of ${AI_LANGUAGES.join(", ")}.`);
  if (typeof body.enabled !== "boolean") throw new BadRequestError("enabled must be true or false.");
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (!reason) throw new BadRequestError("A reason is required.");
  const language = body.language, enabled = body.enabled;
  let evaluationId: string | null = null;
  if (enabled) {
    if (typeof body.evaluationId !== "string" || !body.evaluationId) throw new ConflictError("A language is switched on only with a recorded evaluation of it: give its evaluationId.");
    const ev = await prisma.aiLanguageEvaluation.findUnique({ where: { id: body.evaluationId }, select: { id: true, language: true } });
    if (!ev) throw new NotFoundError("Evaluation not found.");
    if (ev.language !== language) throw new ConflictError(`That evaluation is of "${ev.language}", not "${language}".`);
    evaluationId = ev.id;
  }
  await prisma.$transaction(async (tx) => {
    await tx.aiLanguageSwitch.upsert({
      where: { language }, create: { language, enabled, evaluationId, reason, changedByUserId: platform.userId },
      update: { enabled, evaluationId, reason, changedByUserId: platform.userId, changedAt: new Date() },
    });
    await emitDomainEvent(tx, { type: "AiLanguageSwitchChanged", aggregateId: language, actorUserId: platform.userId, payload: { language, enabled, evaluationId } });
  });
  await recordAuditEvent("platform.ai-language.switch-changed", platform.userId, { language, enabled, evaluationId, reason });
  return { language, enabled, evaluationId };
}
