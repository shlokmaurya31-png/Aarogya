-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "demo" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ClinicFeedback" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "screenshot" BYTEA,
    "screenshotType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClinicFeedback_ticketId_key" ON "ClinicFeedback"("ticketId");

-- CreateIndex
CREATE INDEX "ClinicFeedback_facilityId_createdAt_idx" ON "ClinicFeedback"("facilityId", "createdAt");


-- Row-level security on, like every table.
ALTER TABLE "ClinicFeedback" ENABLE ROW LEVEL SECURITY;
