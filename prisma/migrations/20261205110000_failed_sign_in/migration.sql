-- RAG Phase 8b, decision 2b: a record of every failed password sign-in (app, console, ward tablet). Never the attempted
-- password, nor the identifier typed when no account matched. Additive only.
CREATE TABLE "FailedSignIn" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "surface" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "userId" TEXT,
    "ip" TEXT NOT NULL,
    "userAgent" TEXT,

    CONSTRAINT "FailedSignIn_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FailedSignIn_surface_check" CHECK ("surface" IN ('APP', 'CONSOLE', 'WARD')),
    CONSTRAINT "FailedSignIn_reason_check" CHECK ("reason" IN ('UNKNOWN_ACCOUNT', 'WRONG_PASSWORD', 'ACCOUNT_LOCKED', 'RATE_LIMITED'))
);

CREATE INDEX "FailedSignIn_at_idx" ON "FailedSignIn"("at");
CREATE INDEX "FailedSignIn_userId_at_idx" ON "FailedSignIn"("userId", "at");
CREATE INDEX "FailedSignIn_ip_at_idx" ON "FailedSignIn"("ip", "at");
