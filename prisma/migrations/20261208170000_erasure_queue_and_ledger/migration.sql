-- Security wave 1: retried object deletions and the erasure ledger. Additive only.
-- CreateTable
CREATE TABLE "PendingObjectDeletion" (
    "id" TEXT NOT NULL,
    "storageRef" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastErrorKind" TEXT,
    "alertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingObjectDeletion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeletionLedgerEntry" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "objectCount" INTEGER NOT NULL,

    CONSTRAINT "DeletionLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PendingObjectDeletion_storageRef_key" ON "PendingObjectDeletion"("storageRef");

-- CreateIndex
CREATE INDEX "PendingObjectDeletion_nextAttemptAt_idx" ON "PendingObjectDeletion"("nextAttemptAt");

-- CreateIndex
CREATE INDEX "DeletionLedgerEntry_personId_idx" ON "DeletionLedgerEntry"("personId");


-- Row-level security on, like every table (20261208160000).
ALTER TABLE "PendingObjectDeletion" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "DeletionLedgerEntry" ENABLE ROW LEVEL SECURITY;
