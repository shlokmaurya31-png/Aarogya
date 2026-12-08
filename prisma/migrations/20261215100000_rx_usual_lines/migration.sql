-- CreateTable
CREATE TABLE "RxUsualLine" (
    "id" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "innKey" TEXT NOT NULL,
    "form" TEXT,
    "strength" TEXT,
    "dose" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "days" INTEGER,
    "timing" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RxUsualLine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RxUsualLine_facilityId_staffId_innKey_key" ON "RxUsualLine"("facilityId", "staffId", "innKey");


-- Row-level security on, like every table.
ALTER TABLE "RxUsualLine" ENABLE ROW LEVEL SECURITY;
