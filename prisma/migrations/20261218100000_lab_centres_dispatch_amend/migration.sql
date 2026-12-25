-- CreateEnum
CREATE TYPE "SampleDispatchStatus" AS ENUM ('SENT', 'RECEIVED');

-- AlterEnum
ALTER TYPE "PersonNotificationKind" ADD VALUE 'LAB_REPORT_AMENDED';

-- AlterTable
ALTER TABLE "LabAccession" ADD COLUMN     "amendedAt" TIMESTAMP(3),
ADD COLUMN     "amendments" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "collectionFacilityId" TEXT;

-- CreateTable
CREATE TABLE "LabRoute" (
    "id" TEXT NOT NULL,
    "centreFacilityId" TEXT NOT NULL,
    "labFacilityId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LabRoute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SampleDispatch" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "centreFacilityId" TEXT NOT NULL,
    "labFacilityId" TEXT NOT NULL,
    "status" "SampleDispatchStatus" NOT NULL DEFAULT 'SENT',
    "sentAt" TIMESTAMP(3) NOT NULL,
    "sentByUserId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "SampleDispatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SampleDispatchItem" (
    "id" TEXT NOT NULL,
    "dispatchId" TEXT NOT NULL,
    "accessionId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3),
    "receivedByUserId" TEXT,

    CONSTRAINT "SampleDispatchItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LabRoute_centreFacilityId_key" ON "LabRoute"("centreFacilityId");

-- CreateIndex
CREATE INDEX "LabRoute_labFacilityId_idx" ON "LabRoute"("labFacilityId");

-- CreateIndex
CREATE UNIQUE INDEX "SampleDispatch_code_key" ON "SampleDispatch"("code");

-- CreateIndex
CREATE INDEX "SampleDispatch_labFacilityId_status_idx" ON "SampleDispatch"("labFacilityId", "status");

-- CreateIndex
CREATE INDEX "SampleDispatch_centreFacilityId_sentAt_idx" ON "SampleDispatch"("centreFacilityId", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "SampleDispatchItem_accessionId_key" ON "SampleDispatchItem"("accessionId");

-- CreateIndex
CREATE INDEX "SampleDispatchItem_dispatchId_idx" ON "SampleDispatchItem"("dispatchId");

-- CreateIndex
CREATE INDEX "LabAccession_collectionFacilityId_status_idx" ON "LabAccession"("collectionFacilityId", "status");


-- Row-level security on, like every table.
ALTER TABLE "LabRoute" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SampleDispatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SampleDispatchItem" ENABLE ROW LEVEL SECURITY;
