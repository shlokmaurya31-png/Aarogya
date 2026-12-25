-- CreateEnum
CREATE TYPE "LabRequisitionStatus" AS ENUM ('REQUESTED', 'ACCEPTED', 'DECLINED', 'REPORTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LabAccessionSource" AS ENUM ('REQUISITION', 'BOOKING', 'WALK_IN');

-- CreateEnum
CREATE TYPE "LabAccessionStatus" AS ENUM ('OPEN', 'RELEASED');

-- CreateEnum
CREATE TYPE "LabBookingStatus" AS ENUM ('REQUESTED', 'ACCEPTED', 'COLLECTED', 'NOT_COLLECTED', 'REPORTED', 'DECLINED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LabCallParty" AS ENUM ('DOCTOR', 'PATIENT');

-- CreateEnum
CREATE TYPE "LabCallOutcome" AS ENUM ('REACHED', 'NOT_REACHED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PersonNotificationKind" ADD VALUE 'LAB_REPORT_READY';
ALTER TYPE "PersonNotificationKind" ADD VALUE 'LAB_CRITICAL';

-- AlterEnum
ALTER TYPE "PersonLinkMethod" ADD VALUE 'LAB_ORDER';

-- AlterTable
ALTER TABLE "LabTestCatalog" ADD COLUMN     "priceMinor" INTEGER;

-- CreateTable
CREATE TABLE "LabSettings" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "letterhead" JSONB NOT NULL,
    "nablNumber" TEXT,
    "pathologistName" TEXT NOT NULL,
    "pathologistRegistration" TEXT NOT NULL,
    "homePincodes" TEXT[],
    "setupCompletedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByUserId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabRequisition" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "orderingStaffId" TEXT NOT NULL,
    "orderingUserId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "personId" TEXT,
    "labFacilityId" TEXT NOT NULL,
    "tests" JSONB NOT NULL,
    "status" "LabRequisitionStatus" NOT NULL DEFAULT 'REQUESTED',
    "declineReason" TEXT,
    "accessionId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LabRequisition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabAccession" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "source" "LabAccessionSource" NOT NULL,
    "requisitionId" TEXT,
    "bookingId" TEXT,
    "code" TEXT NOT NULL,
    "status" "LabAccessionStatus" NOT NULL DEFAULT 'OPEN',
    "critical" BOOLEAN NOT NULL DEFAULT false,
    "documentId" TEXT,
    "acceptedByUserId" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "LabAccession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabBooking" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "bookedByPersonId" TEXT NOT NULL,
    "labFacilityId" TEXT NOT NULL,
    "tests" JSONB NOT NULL,
    "requisitionId" TEXT,
    "homeCollection" BOOLEAN NOT NULL DEFAULT false,
    "slotStart" TIMESTAMP(3) NOT NULL,
    "pincode" TEXT,
    "addressCipher" TEXT,
    "addressKeyVersion" INTEGER,
    "addressPurgeAfter" TIMESTAMP(3),
    "status" "LabBookingStatus" NOT NULL DEFAULT 'REQUESTED',
    "declineReason" TEXT,
    "notCollectedReason" TEXT,
    "accessionId" TEXT,
    "assignedUserId" TEXT,
    "collectedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LabCriticalCall" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "accessionId" TEXT NOT NULL,
    "party" "LabCallParty" NOT NULL,
    "outcome" "LabCallOutcome" NOT NULL,
    "recordedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabCriticalCall_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LabSettings_facilityId_key" ON "LabSettings"("facilityId");

-- CreateIndex
CREATE UNIQUE INDEX "LabRequisition_accessionId_key" ON "LabRequisition"("accessionId");

-- CreateIndex
CREATE INDEX "LabRequisition_labFacilityId_status_createdAt_idx" ON "LabRequisition"("labFacilityId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "LabRequisition_facilityId_createdAt_idx" ON "LabRequisition"("facilityId", "createdAt");

-- CreateIndex
CREATE INDEX "LabRequisition_patientId_idx" ON "LabRequisition"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "LabAccession_encounterId_key" ON "LabAccession"("encounterId");

-- CreateIndex
CREATE UNIQUE INDEX "LabAccession_requisitionId_key" ON "LabAccession"("requisitionId");

-- CreateIndex
CREATE UNIQUE INDEX "LabAccession_bookingId_key" ON "LabAccession"("bookingId");

-- CreateIndex
CREATE UNIQUE INDEX "LabAccession_code_key" ON "LabAccession"("code");

-- CreateIndex
CREATE INDEX "LabAccession_facilityId_acceptedAt_idx" ON "LabAccession"("facilityId", "acceptedAt");

-- CreateIndex
CREATE INDEX "LabAccession_patientId_idx" ON "LabAccession"("patientId");

-- CreateIndex
CREATE UNIQUE INDEX "LabBooking_accessionId_key" ON "LabBooking"("accessionId");

-- CreateIndex
CREATE INDEX "LabBooking_personId_createdAt_idx" ON "LabBooking"("personId", "createdAt");

-- CreateIndex
CREATE INDEX "LabBooking_labFacilityId_status_slotStart_idx" ON "LabBooking"("labFacilityId", "status", "slotStart");

-- CreateIndex
CREATE INDEX "LabBooking_requisitionId_idx" ON "LabBooking"("requisitionId");

-- CreateIndex
CREATE INDEX "LabCriticalCall_facilityId_accessionId_idx" ON "LabCriticalCall"("facilityId", "accessionId");


-- Row-level security on, like every table.
ALTER TABLE "LabSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LabRequisition" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LabAccession" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LabBooking" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LabCriticalCall" ENABLE ROW LEVEL SECURITY;
