-- RAG Phase 8b, decision 2d: a per-facility AI switch. No row means on (today's behaviour); additive only.
CREATE TABLE "FacilityAiSwitch" (
    "facilityId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "reason" TEXT NOT NULL,
    "changedByUserId" TEXT NOT NULL,
    "changedVia" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacilityAiSwitch_pkey" PRIMARY KEY ("facilityId"),
    CONSTRAINT "FacilityAiSwitch_changedVia_check" CHECK ("changedVia" IN ('HOSPITAL_ADMIN', 'CONSOLE'))
);

ALTER TABLE "FacilityAiSwitch" ADD CONSTRAINT "FacilityAiSwitch_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
