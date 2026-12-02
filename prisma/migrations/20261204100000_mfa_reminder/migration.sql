-- Decision 3b (RAG Phase 8a): authenticator setup reminders (7 days and 1 day before it's required). Additive only.
CREATE TABLE "MfaReminder" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dueBy" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailSentAt" TIMESTAMP(3),
    "dismissedAt" TIMESTAMP(3),

    CONSTRAINT "MfaReminder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MfaReminder_userId_kind_dueBy_key" ON "MfaReminder"("userId", "kind", "dueBy");
CREATE INDEX "MfaReminder_userId_dismissedAt_idx" ON "MfaReminder"("userId", "dismissedAt");

ALTER TABLE "MfaReminder" ADD CONSTRAINT "MfaReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
