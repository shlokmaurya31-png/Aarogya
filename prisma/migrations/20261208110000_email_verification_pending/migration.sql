-- Security wave 1: a self-registered account waits for its owner to confirm the email. Additive; existing accounts stay usable.
-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailVerificationPending" BOOLEAN NOT NULL DEFAULT false;

