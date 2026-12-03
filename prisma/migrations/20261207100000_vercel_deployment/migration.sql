-- Console 3 (docs/PLATFORM_CONSOLE_DESIGN.md §14 i): Vercel deploy history, imported with a read-only token. Additive only.
-- CreateEnum
CREATE TYPE "VercelDeployState" AS ENUM ('QUEUED', 'INITIALIZING', 'BUILDING', 'READY', 'ERROR', 'CANCELED', 'UNKNOWN');

-- CreateTable
CREATE TABLE "VercelDeployment" (
    "uid" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "state" "VercelDeployState" NOT NULL,
    "target" TEXT,
    "url" TEXT,
    "commitSha" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "VercelDeployment_pkey" PRIMARY KEY ("uid")
);

-- CreateIndex
CREATE INDEX "VercelDeployment_createdAt_idx" ON "VercelDeployment"("createdAt");

