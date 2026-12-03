-- Console 2 (docs/PLATFORM_CONSOLE_DESIGN.md §8-15): rollup tables, Facility.stateName and the console's own tables. Additive only.
-- CreateEnum
CREATE TYPE "LaunchItemStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'DONE', 'BLOCKED', 'WAIVED');

-- CreateEnum
CREATE TYPE "SupportTicketStatus" AS ENUM ('OPEN', 'WAITING', 'RESOLVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "AnnouncementStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'SENT', 'CANCELLED');

-- AlterTable
ALTER TABLE "Facility" ADD COLUMN     "stateName" TEXT;

-- CreateTable
CREATE TABLE "PlatformMetricDaily" (
    "id" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "dimKey" TEXT NOT NULL,
    "dims" JSONB NOT NULL,
    "value" BIGINT NOT NULL,
    "sum" BIGINT,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformMetricDaily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformMetricHourly" (
    "id" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "hour" TIMESTAMP(3) NOT NULL,
    "dimKey" TEXT NOT NULL,
    "dims" JSONB NOT NULL,
    "value" BIGINT NOT NULL,
    "sum" BIGINT,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformMetricHourly_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DirectorySearchMiss" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "specialty" TEXT,
    "language" TEXT,
    "city" TEXT,

    CONSTRAINT "DirectorySearchMiss_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformLead" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT,
    "stateName" TEXT,
    "stage" TEXT NOT NULL,
    "ownerUserId" TEXT,
    "nextStep" TEXT,
    "dueAt" TIMESTAMP(3),
    "notes" TEXT,
    "contacts" JSONB NOT NULL DEFAULT '[]',
    "organizationId" TEXT,
    "checklist" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformLead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformLeadEvent" (
    "id" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "fromStage" TEXT,
    "toStage" TEXT NOT NULL,
    "byUserId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,

    CONSTRAINT "PlatformLeadEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformNote" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "byUserId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PlatformNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LaunchItem" (
    "id" TEXT NOT NULL,
    "tracker" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "ownerUserId" TEXT,
    "ownerLabel" TEXT,
    "dueAt" TIMESTAMP(3),
    "status" "LaunchItemStatus" NOT NULL DEFAULT 'OPEN',
    "blocking" BOOLEAN NOT NULL DEFAULT false,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "evidenceUrl" TEXT,
    "reviewer" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LaunchItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LaunchItemEvent" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "byUserId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "change" JSONB NOT NULL,

    CONSTRAINT "LaunchItemEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportTicket" (
    "id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "organizationId" TEXT,
    "accountId" TEXT,
    "status" "SupportTicketStatus" NOT NULL DEFAULT 'OPEN',
    "ownerUserId" TEXT,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "slaHours" INTEGER NOT NULL DEFAULT 48,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportTicketEvent" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "byUserId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "text" TEXT NOT NULL,

    CONSTRAINT "SupportTicketEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Announcement" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" TEXT NOT NULL,
    "organizationIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "AnnouncementStatus" NOT NULL DEFAULT 'DRAFT',
    "maintenance" BOOLEAN NOT NULL DEFAULT false,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "Announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeatureFlag" (
    "key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "dangerous" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeatureFlag_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "FacilityFeature" (
    "flagKey" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "byUserId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacilityFeature_pkey" PRIMARY KEY ("flagKey","organizationId")
);

-- CreateTable
CREATE TABLE "CostEntry" (
    "id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "component" TEXT NOT NULL,
    "amountUsd" DECIMAL(12,2) NOT NULL,
    "kind" TEXT NOT NULL,
    "note" TEXT,
    "byUserId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CostEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConsoleSavedView" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsoleSavedView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlatformMetricDaily_metric_day_idx" ON "PlatformMetricDaily"("metric", "day");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformMetricDaily_metric_day_dimKey_key" ON "PlatformMetricDaily"("metric", "day", "dimKey");

-- CreateIndex
CREATE INDEX "PlatformMetricHourly_metric_hour_idx" ON "PlatformMetricHourly"("metric", "hour");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformMetricHourly_metric_hour_dimKey_key" ON "PlatformMetricHourly"("metric", "hour", "dimKey");

-- CreateIndex
CREATE INDEX "DirectorySearchMiss_at_idx" ON "DirectorySearchMiss"("at");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformLead_organizationId_key" ON "PlatformLead"("organizationId");

-- CreateIndex
CREATE INDEX "PlatformLead_stage_idx" ON "PlatformLead"("stage");

-- CreateIndex
CREATE INDEX "PlatformLeadEvent_leadId_at_idx" ON "PlatformLeadEvent"("leadId", "at");

-- CreateIndex
CREATE INDEX "PlatformNote_organizationId_at_idx" ON "PlatformNote"("organizationId", "at");

-- CreateIndex
CREATE INDEX "LaunchItem_tracker_status_idx" ON "LaunchItem"("tracker", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LaunchItem_tracker_key_key" ON "LaunchItem"("tracker", "key");

-- CreateIndex
CREATE INDEX "LaunchItemEvent_itemId_at_idx" ON "LaunchItemEvent"("itemId", "at");

-- CreateIndex
CREATE INDEX "SupportTicket_status_openedAt_idx" ON "SupportTicket"("status", "openedAt");

-- CreateIndex
CREATE INDEX "SupportTicket_organizationId_idx" ON "SupportTicket"("organizationId");

-- CreateIndex
CREATE INDEX "SupportTicketEvent_ticketId_at_idx" ON "SupportTicketEvent"("ticketId", "at");

-- CreateIndex
CREATE INDEX "Announcement_status_createdAt_idx" ON "Announcement"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CostEntry_month_component_kind_key" ON "CostEntry"("month", "component", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "ConsoleSavedView_userId_name_key" ON "ConsoleSavedView"("userId", "name");

-- AddForeignKey
ALTER TABLE "PlatformLeadEvent" ADD CONSTRAINT "PlatformLeadEvent_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "PlatformLead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LaunchItemEvent" ADD CONSTRAINT "LaunchItemEvent_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "LaunchItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportTicketEvent" ADD CONSTRAINT "SupportTicketEvent_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FacilityFeature" ADD CONSTRAINT "FacilityFeature_flagKey_fkey" FOREIGN KEY ("flagKey") REFERENCES "FeatureFlag"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

