-- Decision 3c (RAG Phase 8a): which offline unlock verifier issues are still good (no secret stored). Additive only.
CREATE TABLE "WardOfflineVerifier" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "facilityId" TEXT NOT NULL,
    "salt" TEXT NOT NULL,
    "logN" INTEGER NOT NULL,
    "r" INTEGER NOT NULL,
    "p" INTEGER NOT NULL,
    "keyLength" INTEGER NOT NULL,
    "tokenVersion" INTEGER NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "replacedAt" TIMESTAMP(3),

    CONSTRAINT "WardOfflineVerifier_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WardOfflineVerifier_deviceId_userId_idx" ON "WardOfflineVerifier"("deviceId", "userId");

ALTER TABLE "WardOfflineVerifier" ADD CONSTRAINT "WardOfflineVerifier_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WardDevice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
