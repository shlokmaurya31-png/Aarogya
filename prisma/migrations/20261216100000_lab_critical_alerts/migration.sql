-- CreateEnum
CREATE TYPE "LabCriticalAlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'ESCALATED', 'PATIENT_TOLD');

-- AlterEnum
ALTER TYPE "PersonNotificationKind" ADD VALUE 'LAB_CONTACT_DOCTOR';

-- CreateTable
CREATE TABLE "LabCriticalAlert" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "accessionId" TEXT NOT NULL,
    "requisitionId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "encounterId" TEXT,
    "orderingStaffId" TEXT NOT NULL,
    "status" "LabCriticalAlertStatus" NOT NULL DEFAULT 'OPEN',
    "raisedAt" TIMESTAMP(3) NOT NULL,
    "escalateAfter" TIMESTAMP(3) NOT NULL,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedByStaffId" TEXT,
    "escalatedAt" TIMESTAMP(3),
    "escalatedToStaffId" TEXT,
    "patientToldAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LabCriticalAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffAlertPreference" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channel" "MessagingChannel" NOT NULL,
    "status" "MessagingOptStatus" NOT NULL,
    "loginPhoneId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffAlertPreference_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LabCriticalAlert_accessionId_key" ON "LabCriticalAlert"("accessionId");

-- CreateIndex
CREATE INDEX "LabCriticalAlert_status_escalateAfter_idx" ON "LabCriticalAlert"("status", "escalateAfter");

-- CreateIndex
CREATE INDEX "LabCriticalAlert_facilityId_status_idx" ON "LabCriticalAlert"("facilityId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "StaffAlertPreference_userId_channel_key" ON "StaffAlertPreference"("userId", "channel");


-- Row-level security on, like every table.
ALTER TABLE "LabCriticalAlert" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StaffAlertPreference" ENABLE ROW LEVEL SECURITY;
