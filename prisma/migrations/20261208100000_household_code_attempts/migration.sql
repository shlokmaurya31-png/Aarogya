-- Security wave 1: wrong tries at a household code (the fifth voids it). Additive only.
-- AlterTable
ALTER TABLE "DependentConsent" ADD COLUMN     "failedAttempts" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "ParentalConsent" ADD COLUMN     "failedAttempts" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "MemberClaim" ADD COLUMN     "failedAttempts" INTEGER NOT NULL DEFAULT 0;

