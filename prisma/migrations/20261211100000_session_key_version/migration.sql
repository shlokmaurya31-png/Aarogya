-- Security wave 2: the signing-key version of each session (rotation). Additive only.
-- AlterTable
ALTER TABLE "UserSession" ADD COLUMN     "keyVersion" INTEGER NOT NULL DEFAULT 0;

