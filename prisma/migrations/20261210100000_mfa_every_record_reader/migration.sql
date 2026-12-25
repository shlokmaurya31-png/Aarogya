-- Security wave 2: MFA for every record reader: recovery codes, admin-assisted resets, app passkeys, ward tablet credentials. Additive only.
-- CreateEnum
CREATE TYPE "MfaResetStatus" AS ENUM ('PENDING', 'EXECUTED', 'REFUSED', 'CANCELLED');

-- AlterTable
ALTER TABLE "UserSession" ADD COLUMN     "viaWardDevice" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "WardDevice" ADD COLUMN     "credentialHash" TEXT,
ADD COLUMN     "credentialIssuedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "PlatformPasskey" ADD COLUMN     "scope" TEXT NOT NULL DEFAULT 'CONSOLE';

-- CreateTable
CREATE TABLE "MfaRecoveryCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "MfaRecoveryCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MfaResetRequest" (
    "id" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "facilityId" TEXT,
    "requestedByUserId" TEXT NOT NULL,
    "approvedByUserId" TEXT,
    "via" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "MfaResetStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "MfaResetRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MfaRecoveryCode_codeHash_key" ON "MfaRecoveryCode"("codeHash");

-- CreateIndex
CREATE INDEX "MfaRecoveryCode_userId_usedAt_idx" ON "MfaRecoveryCode"("userId", "usedAt");

-- CreateIndex
CREATE INDEX "MfaResetRequest_facilityId_status_idx" ON "MfaResetRequest"("facilityId", "status");

-- CreateIndex
CREATE INDEX "MfaResetRequest_targetUserId_idx" ON "MfaResetRequest"("targetUserId");


-- Row-level security on, like every table.
ALTER TABLE "MfaRecoveryCode" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MfaResetRequest" ENABLE ROW LEVEL SECURITY;
