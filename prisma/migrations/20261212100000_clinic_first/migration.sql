-- Clinic first (docs/PROVIDER_MODEL_DESIGN.md, docs/CLINIC_DESIGN.md, docs/MESSAGING_DESIGN.md). Additive only: new enums,
-- new tables, two nullable columns. Nothing existing is rewritten; the one back-fill below sets a fact, not a guess.
-- AlterEnum (additive): a clinic prescription notice in the app.
ALTER TYPE "PersonNotificationKind" ADD VALUE 'PRESCRIPTION_READY';

-- CreateEnum
CREATE TYPE "FacilityKind" AS ENUM ('HOSPITAL', 'CLINIC', 'LAB', 'COLLECTION_CENTRE');

-- CreateEnum
CREATE TYPE "ClinicPaperSize" AS ENUM ('A5', 'A4');

-- CreateEnum
CREATE TYPE "ClinicTokenSource" AS ENUM ('WALK_IN', 'APPOINTMENT');

-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('DUE', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BrandReviewStatus" AS ENUM ('PENDING_PHARMACIST_REVIEW', 'REVIEWED');

-- CreateEnum
CREATE TYPE "ClinicPhoneCodePurpose" AS ENUM ('RECORD_ACCESS', 'MESSAGING_OPT_IN');

-- CreateEnum
CREATE TYPE "ClinicPhoneCodeStatus" AS ENUM ('SENT', 'CONFIRMED', 'EXPIRED', 'VOID');

-- CreateEnum
CREATE TYPE "MessagingChannel" AS ENUM ('WHATSAPP', 'SMS');

-- CreateEnum
CREATE TYPE "MessagingOptStatus" AS ENUM ('OPTED_IN', 'OPTED_OUT');

-- CreateEnum
CREATE TYPE "MessagingOptSource" AS ENUM ('APP', 'CLINIC_DESK', 'LAB_DESK');

-- CreateEnum
CREATE TYPE "OutboundMessageOwner" AS ENUM ('PERSON', 'FACILITY_PATIENT', 'STAFF');

-- CreateEnum
CREATE TYPE "OutboundMessageStatus" AS ENUM ('QUEUED', 'SENT', 'FAILED', 'FELL_BACK', 'SKIPPED');

-- AlterTable
ALTER TABLE "Facility" ADD COLUMN     "kind" "FacilityKind";

-- AlterTable
ALTER TABLE "UserSession" ADD COLUMN     "activeFacilityId" TEXT;

-- CreateTable
CREATE TABLE "ClinicSettings" (
    "facilityId" TEXT NOT NULL,
    "letterhead" JSONB NOT NULL,
    "tokenPrefix" TEXT NOT NULL DEFAULT 'A',
    "paperSize" "ClinicPaperSize" NOT NULL DEFAULT 'A5',
    "pharmacyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "maxDoctors" INTEGER NOT NULL DEFAULT 10,
    "setupCompletedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicSettings_pkey" PRIMARY KEY ("facilityId")
);

-- CreateTable
CREATE TABLE "ClinicRoom" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicToken" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "queueEntryId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "source" "ClinicTokenSource" NOT NULL,
    "roomId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RxFavourite" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RxFavourite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowUp" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "encounterId" TEXT NOT NULL,
    "dueOn" TEXT NOT NULL,
    "status" "FollowUpStatus" NOT NULL DEFAULT 'DUE',
    "reminderQueuedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FollowUp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicDayClose" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "closedByUserId" TEXT NOT NULL,
    "totals" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClinicDayClose_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BrandMedicine" (
    "id" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "brandKey" TEXT NOT NULL,
    "innName" TEXT NOT NULL,
    "strength" TEXT,
    "form" TEXT,
    "reviewStatus" "BrandReviewStatus" NOT NULL DEFAULT 'PENDING_PHARMACIST_REVIEW',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BrandMedicine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ClinicPhoneCode" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "purpose" "ClinicPhoneCodePurpose" NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "status" "ClinicPhoneCodeStatus" NOT NULL DEFAULT 'SENT',
    "accessRequestId" TEXT,
    "channels" "MessagingChannel"[] DEFAULT ARRAY[]::"MessagingChannel"[],
    "requestedByUserId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "ClinicPhoneCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessagingPreference" (
    "id" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "channel" "MessagingChannel" NOT NULL,
    "status" "MessagingOptStatus" NOT NULL,
    "contactId" TEXT,
    "source" "MessagingOptSource" NOT NULL,
    "recordedByUserId" TEXT,
    "showSenderName" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessagingPreference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FacilityMessagingConsent" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "channel" "MessagingChannel" NOT NULL,
    "status" "MessagingOptStatus" NOT NULL,
    "phoneVerifiedAt" TIMESTAMP(3) NOT NULL,
    "recordedByUserId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacilityMessagingConsent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutboundMessage" (
    "id" TEXT NOT NULL,
    "ownerType" "OutboundMessageOwner" NOT NULL,
    "personId" TEXT,
    "facilityId" TEXT,
    "patientId" TEXT,
    "recipientUserId" TEXT,
    "channel" "MessagingChannel" NOT NULL,
    "template" TEXT NOT NULL,
    "templateVersion" INTEGER NOT NULL,
    "language" TEXT NOT NULL,
    "refs" JSONB NOT NULL DEFAULT '{}',
    "status" "OutboundMessageStatus" NOT NULL DEFAULT 'QUEUED',
    "statusReason" TEXT,
    "maskedTo" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "OutboundMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageLinkToken" (
    "id" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "patientId" TEXT NOT NULL,
    "personId" TEXT,
    "clinicalDocumentId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "opens" INTEGER NOT NULL DEFAULT 0,
    "maxOpens" INTEGER NOT NULL DEFAULT 3,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageLinkToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClinicRoom_facilityId_name_key" ON "ClinicRoom"("facilityId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicToken_queueEntryId_key" ON "ClinicToken"("queueEntryId");

-- CreateIndex
CREATE INDEX "ClinicToken_facilityId_day_idx" ON "ClinicToken"("facilityId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicToken_facilityId_day_number_key" ON "ClinicToken"("facilityId", "day", "number");

-- CreateIndex
CREATE INDEX "RxFavourite_facilityId_staffId_idx" ON "RxFavourite"("facilityId", "staffId");

-- CreateIndex
CREATE INDEX "FollowUp_facilityId_dueOn_status_idx" ON "FollowUp"("facilityId", "dueOn", "status");

-- CreateIndex
CREATE INDEX "FollowUp_status_dueOn_idx" ON "FollowUp"("status", "dueOn");

-- CreateIndex
CREATE INDEX "FollowUp_encounterId_idx" ON "FollowUp"("encounterId");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicDayClose_facilityId_day_key" ON "ClinicDayClose"("facilityId", "day");

-- CreateIndex
CREATE INDEX "BrandMedicine_brandKey_idx" ON "BrandMedicine"("brandKey");

-- CreateIndex
CREATE UNIQUE INDEX "BrandMedicine_brandKey_innName_key" ON "BrandMedicine"("brandKey", "innName");

-- CreateIndex
CREATE UNIQUE INDEX "ClinicPhoneCode_accessRequestId_key" ON "ClinicPhoneCode"("accessRequestId");

-- CreateIndex
CREATE INDEX "ClinicPhoneCode_facilityId_patientId_idx" ON "ClinicPhoneCode"("facilityId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "MessagingPreference_personId_channel_key" ON "MessagingPreference"("personId", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "FacilityMessagingConsent_facilityId_patientId_channel_key" ON "FacilityMessagingConsent"("facilityId", "patientId", "channel");

-- CreateIndex
CREATE INDEX "OutboundMessage_status_createdAt_idx" ON "OutboundMessage"("status", "createdAt");

-- CreateIndex
CREATE INDEX "OutboundMessage_personId_idx" ON "OutboundMessage"("personId");

-- CreateIndex
CREATE INDEX "OutboundMessage_facilityId_patientId_idx" ON "OutboundMessage"("facilityId", "patientId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageLinkToken_tokenHash_key" ON "MessageLinkToken"("tokenHash");

-- CreateIndex
CREATE INDEX "MessageLinkToken_personId_idx" ON "MessageLinkToken"("personId");

-- CreateIndex
CREATE INDEX "MessageLinkToken_facilityId_patientId_idx" ON "MessageLinkToken"("facilityId", "patientId");


-- Facility.kind: existing facilities stay NULL (read as HOSPITAL), except a facility that IS a doctor's own clinic:
-- the facility of an active CLINIC practice location (made by addClinicLocation). That is a recorded fact, not a guess.
UPDATE "Facility" f SET "kind" = 'CLINIC'
WHERE f."kind" IS NULL
  AND EXISTS (SELECT 1 FROM "PracticeLocation" pl WHERE pl."facilityId" = f."id" AND pl."kind" = 'CLINIC' AND pl."active" = true);

-- Integrity the services rely on.
ALTER TABLE "ClinicToken" ADD CONSTRAINT "ClinicToken_number_positive" CHECK ("number" > 0);
ALTER TABLE "ClinicToken" ADD CONSTRAINT "ClinicToken_day_format" CHECK ("day" ~ '^\d{4}-\d{2}-\d{2}$');
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_dueOn_format" CHECK ("dueOn" ~ '^\d{4}-\d{2}-\d{2}$');
ALTER TABLE "ClinicDayClose" ADD CONSTRAINT "ClinicDayClose_day_format" CHECK ("day" ~ '^\d{4}-\d{2}-\d{2}$');
ALTER TABLE "ClinicSettings" ADD CONSTRAINT "ClinicSettings_maxDoctors_range" CHECK ("maxDoctors" BETWEEN 1 AND 10);
ALTER TABLE "ClinicPhoneCode" ADD CONSTRAINT "ClinicPhoneCode_attempts_range" CHECK ("attempts" BETWEEN 0 AND 5);
ALTER TABLE "MessageLinkToken" ADD CONSTRAINT "MessageLinkToken_opens_range" CHECK ("opens" >= 0 AND "opens" <= "maxOpens" AND "maxOpens" BETWEEN 1 AND 3);
ALTER TABLE "OutboundMessage" ADD CONSTRAINT "OutboundMessage_owner" CHECK (
  ("ownerType" = 'PERSON' AND "personId" IS NOT NULL AND "recipientUserId" IS NULL) OR
  ("ownerType" = 'FACILITY_PATIENT' AND "personId" IS NULL AND "facilityId" IS NOT NULL AND "patientId" IS NOT NULL AND "recipientUserId" IS NULL) OR
  ("ownerType" = 'STAFF' AND "personId" IS NULL AND "recipientUserId" IS NOT NULL)
);

-- Row-level security on, like every table.
ALTER TABLE "ClinicSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClinicRoom" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClinicToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RxFavourite" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FollowUp" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClinicDayClose" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BrandMedicine" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ClinicPhoneCode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessagingPreference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "FacilityMessagingConsent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OutboundMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MessageLinkToken" ENABLE ROW LEVEL SECURITY;
