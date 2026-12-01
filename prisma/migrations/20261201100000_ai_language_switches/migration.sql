-- RAG Phase 7 (3b): per-language AI Q&A switches. Additive only.
ALTER TYPE "AiInteractionOutcome" ADD VALUE IF NOT EXISTS 'LANGUAGE_UNAVAILABLE';

CREATE TABLE "AiLanguageEvaluation" (
    "id" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "link" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "recordedByUserId" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiLanguageEvaluation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiLanguageEvaluation_language_recordedAt_idx" ON "AiLanguageEvaluation"("language", "recordedAt");

CREATE TABLE "AiLanguageSwitch" (
    "language" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "evaluationId" TEXT,
    "reason" TEXT NOT NULL,
    "changedByUserId" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiLanguageSwitch_pkey" PRIMARY KEY ("language")
);
ALTER TABLE "AiLanguageSwitch" ADD CONSTRAINT "AiLanguageSwitch_evaluationId_fkey" FOREIGN KEY ("evaluationId") REFERENCES "AiLanguageEvaluation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
