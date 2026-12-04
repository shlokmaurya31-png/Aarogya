-- Security wave 1: the record-access log (append-only) and platform break-glass. Additive only.
-- CreateEnum
CREATE TYPE "RecordAccessSurface" AS ENUM ('CHART', 'TIMELINE', 'SUMMARY', 'DOCUMENT', 'AI_ANSWER');

-- CreateEnum
CREATE TYPE "RecordAccessPurpose" AS ENUM ('CARE', 'SELF_ACCESS', 'PLATFORM_BREAK_GLASS');

-- CreateEnum
CREATE TYPE "PlatformBreakGlassMode" AS ENUM ('TWO_PERSON', 'SINGLE_OWNER');

-- CreateEnum
CREATE TYPE "PlatformBreakGlassStatus" AS ENUM ('AWAITING_APPROVAL', 'APPROVED', 'REFUSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "RecordAccessLog" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "surface" "RecordAccessSurface" NOT NULL,
    "purpose" "RecordAccessPurpose" NOT NULL,
    "breakGlassId" TEXT,

    CONSTRAINT "RecordAccessLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformBreakGlass" (
    "id" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "approverUserId" TEXT,
    "facilityId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "mode" "PlatformBreakGlassMode" NOT NULL,
    "status" "PlatformBreakGlassStatus" NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "activatesAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "PlatformBreakGlass_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RecordAccessLog_facilityId_at_idx" ON "RecordAccessLog"("facilityId", "at");

-- CreateIndex
CREATE INDEX "RecordAccessLog_patientId_at_idx" ON "RecordAccessLog"("patientId", "at");

-- CreateIndex
CREATE INDEX "RecordAccessLog_actorUserId_at_idx" ON "RecordAccessLog"("actorUserId", "at");

-- CreateIndex
CREATE INDEX "PlatformBreakGlass_requesterUserId_status_idx" ON "PlatformBreakGlass"("requesterUserId", "status");

-- CreateIndex
CREATE INDEX "PlatformBreakGlass_patientId_idx" ON "PlatformBreakGlass"("patientId");


-- The record-access log is append-only: no update, delete or truncate, for anyone.
CREATE OR REPLACE FUNCTION "record_access_log_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'RecordAccessLog is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "RecordAccessLog_append_only" BEFORE UPDATE OR DELETE ON "RecordAccessLog" FOR EACH ROW EXECUTE FUNCTION "record_access_log_append_only"();
CREATE TRIGGER "RecordAccessLog_no_truncate" BEFORE TRUNCATE ON "RecordAccessLog" FOR EACH STATEMENT EXECUTE FUNCTION "record_access_log_append_only"();
