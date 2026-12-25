-- A clinic prescription keeps the strength the doctor chose. Additive: existing orders stay NULL (never guessed).
-- AlterTable
ALTER TABLE "MedicationOrder" ADD COLUMN     "strength" TEXT;
