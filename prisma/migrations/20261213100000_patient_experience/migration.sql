-- Patient experience (docs/PATIENT_EXPERIENCE_DESIGN.md). Additive only: new enums and values, new person-owned tables.
-- Nothing existing is rewritten or back-filled.

-- CreateEnum
CREATE TYPE "AbdmPullStatus" AS ENUM ('REQUESTED', 'GRANTED', 'DENIED', 'FETCHED', 'FAILED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ReminderKind" AS ENUM ('MEDICINE', 'FOLLOW_UP');

-- CreateEnum
CREATE TYPE "ReminderStatus" AS ENUM ('ACTIVE', 'STOPPED', 'ENDED');

-- CreateEnum
CREATE TYPE "ReminderChannel" AS ENUM ('APP', 'WHATSAPP', 'SMS');

-- CreateEnum
CREATE TYPE "ReminderDoseStatus" AS ENUM ('DUE', 'SENT', 'TAKEN', 'SKIPPED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "ShareCategory" ADD VALUE 'ABDM';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PersonNotificationKind" ADD VALUE 'ABDM_RECORDS_ARRIVED';
ALTER TYPE "PersonNotificationKind" ADD VALUE 'REMINDER_DUE';

-- CreateTable
CREATE TABLE "AbdmPull" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "abhaAddress" TEXT NOT NULL,
    "hipId" TEXT NOT NULL,
    "hipName" TEXT NOT NULL,
    "hiTypes" TEXT[],
    "fromDate" TIMESTAMP(3) NOT NULL,
    "toDate" TIMESTAMP(3) NOT NULL,
    "status" "AbdmPullStatus" NOT NULL DEFAULT 'REQUESTED',
    "consentRequestId" TEXT,
    "consentArtefactId" TEXT,
    "purpose" TEXT NOT NULL DEFAULT 'SELF',
    "artefactExpiresAt" TIMESTAMP(3),
    "requestedByUserId" TEXT NOT NULL,
    "statusReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AbdmPull_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalRecord" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "pullId" TEXT NOT NULL,
    "hipId" TEXT NOT NULL,
    "hipName" TEXT NOT NULL,
    "hiType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "entries" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "ExternalRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReminderPlan" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "recipientPersonId" TEXT NOT NULL,
    "kind" "ReminderKind" NOT NULL,
    "medicationOrderId" TEXT,
    "followUpId" TEXT,
    "times" TEXT[],
    "startsOn" TEXT NOT NULL,
    "endsOn" TEXT,
    "channel" "ReminderChannel" NOT NULL DEFAULT 'APP',
    "status" "ReminderStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdByUserId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ReminderPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReminderDose" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" "ReminderDoseStatus" NOT NULL DEFAULT 'DUE',
    "sentAt" TIMESTAMP(3),
    "markedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "ReminderDose_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonNoticeSeen" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "seenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonNoticeSeen_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AbdmPull_personId_createdAt_idx" ON "AbdmPull"("personId", "createdAt");

-- CreateIndex
CREATE INDEX "ExternalRecord_personId_recordedAt_idx" ON "ExternalRecord"("personId", "recordedAt");

-- CreateIndex
CREATE INDEX "ExternalRecord_pullId_idx" ON "ExternalRecord"("pullId");

-- CreateIndex
CREATE INDEX "ReminderPlan_recipientPersonId_status_idx" ON "ReminderPlan"("recipientPersonId", "status");

-- CreateIndex
CREATE INDEX "ReminderPlan_status_idx" ON "ReminderPlan"("status");

-- CreateIndex
CREATE INDEX "ReminderDose_status_dueAt_idx" ON "ReminderDose"("status", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReminderDose_planId_dueAt_key" ON "ReminderDose"("planId", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "PersonNoticeSeen_notificationId_key" ON "PersonNoticeSeen"("notificationId");

-- CreateIndex
CREATE INDEX "PersonNoticeSeen_personId_idx" ON "PersonNoticeSeen"("personId");


-- Row-level security on, like every table.
ALTER TABLE "AbdmPull" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ExternalRecord" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReminderPlan" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ReminderDose" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PersonNoticeSeen" ENABLE ROW LEVEL SECURITY;
