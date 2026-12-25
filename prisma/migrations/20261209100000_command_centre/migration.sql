-- Command centre (docs/PLATFORM_CONSOLE_DESIGN.md §16–20): passkeys, single-owner mode, preferences, reports, job runs, error groups, rate-limit hits, engineering imports. Additive only.
-- CreateEnum
CREATE TYPE "EngineeringRunStatus" AS ENUM ('QUEUED', 'IN_PROGRESS', 'SUCCESS', 'FAILURE', 'CANCELLED', 'OTHER');

-- CreateEnum
CREATE TYPE "EngineeringGateStatus" AS ENUM ('PASS', 'FAIL', 'SKIP');

-- AlterTable
ALTER TABLE "PlatformPendingAction" ADD COLUMN     "executedNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'TWO_PERSON',
ADD COLUMN     "ownerNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "passkeyCredentialId" TEXT;

-- AlterTable
ALTER TABLE "PlatformLead" ADD COLUMN     "expectedMonthlyValueMinor" INTEGER;

-- CreateTable
CREATE TABLE "PlatformPasskey" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "credentialId" TEXT NOT NULL,
    "publicKey" BYTEA NOT NULL,
    "alg" INTEGER NOT NULL,
    "signCount" BIGINT NOT NULL DEFAULT 0,
    "transports" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "PlatformPasskey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformWebAuthnChallenge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "challenge" TEXT NOT NULL,
    "binding" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformWebAuthnChallenge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsoleUserPref" (
    "userId" TEXT NOT NULL,
    "prefs" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConsoleUserPref_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PlatformReport" (
    "id" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "rangeFrom" TIMESTAMP(3) NOT NULL,
    "rangeTo" TIMESTAMP(3) NOT NULL,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "data" JSONB NOT NULL,
    "generatedByUserId" TEXT,
    "scheduleId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformReportSchedule" (
    "id" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "cadence" TEXT NOT NULL,
    "filters" JSONB NOT NULL DEFAULT '{}',
    "recipientUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "nextRunAt" TIMESTAMP(3) NOT NULL,
    "lastRunAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformReportSchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformJobRun" (
    "id" TEXT NOT NULL,
    "job" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "outcome" TEXT NOT NULL,
    "counts" JSONB NOT NULL DEFAULT '{}',
    "errorCode" TEXT,

    CONSTRAINT "PlatformJobRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformErrorGroup" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "errorClass" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformErrorGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateLimitHit" (
    "prefix" TEXT NOT NULL,
    "hour" TIMESTAMP(3) NOT NULL,
    "hits" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "RateLimitHit_pkey" PRIMARY KEY ("prefix","hour")
);

-- CreateTable
CREATE TABLE "EngineeringRun" (
    "id" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "branch" TEXT,
    "commitSha" TEXT,
    "status" "EngineeringRunStatus" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "durationMs" INTEGER,
    "url" TEXT,
    "tests" INTEGER,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EngineeringRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EngineeringGateResult" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "gate" TEXT NOT NULL,
    "status" "EngineeringGateStatus" NOT NULL,
    "durationMs" INTEGER,
    "commitSha" TEXT,
    "at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EngineeringGateResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EngineeringPr" (
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "branch" TEXT NOT NULL,
    "draft" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "url" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EngineeringPr_pkey" PRIMARY KEY ("number")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformPasskey_credentialId_key" ON "PlatformPasskey"("credentialId");

-- CreateIndex
CREATE INDEX "PlatformPasskey_userId_revokedAt_idx" ON "PlatformPasskey"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "PlatformWebAuthnChallenge_userId_expiresAt_idx" ON "PlatformWebAuthnChallenge"("userId", "expiresAt");

-- CreateIndex
CREATE INDEX "PlatformReport_template_createdAt_idx" ON "PlatformReport"("template", "createdAt");

-- CreateIndex
CREATE INDEX "PlatformReport_createdAt_idx" ON "PlatformReport"("createdAt");

-- CreateIndex
CREATE INDEX "PlatformReportSchedule_active_nextRunAt_idx" ON "PlatformReportSchedule"("active", "nextRunAt");

-- CreateIndex
CREATE INDEX "PlatformJobRun_job_startedAt_idx" ON "PlatformJobRun"("job", "startedAt");

-- CreateIndex
CREATE INDEX "PlatformJobRun_startedAt_idx" ON "PlatformJobRun"("startedAt");

-- CreateIndex
CREATE INDEX "PlatformErrorGroup_lastSeenAt_idx" ON "PlatformErrorGroup"("lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformErrorGroup_kind_route_errorClass_fingerprint_key" ON "PlatformErrorGroup"("kind", "route", "errorClass", "fingerprint");

-- CreateIndex
CREATE INDEX "RateLimitHit_hour_idx" ON "RateLimitHit"("hour");

-- CreateIndex
CREATE INDEX "EngineeringRun_startedAt_idx" ON "EngineeringRun"("startedAt");

-- CreateIndex
CREATE INDEX "EngineeringGateResult_gate_at_idx" ON "EngineeringGateResult"("gate", "at");

-- CreateIndex
CREATE UNIQUE INDEX "EngineeringGateResult_runId_gate_key" ON "EngineeringGateResult"("runId", "gate");


-- Security wave 1: row-level security on every table, deny by default (20261208160000); these tables came after it.
ALTER TABLE "PlatformPasskey" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformWebAuthnChallenge" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ConsoleUserPref" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformReport" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformReportSchedule" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformJobRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PlatformErrorGroup" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RateLimitHit" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EngineeringRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EngineeringGateResult" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EngineeringPr" ENABLE ROW LEVEL SECURITY;
