-- Security wave 1: the audit trail and the person access log are append-only in the database; closure keeps a tombstone.
-- CreateTable
CREATE TABLE "AccessHistoryTombstone" (
    "id" TEXT NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "entries" INTEGER NOT NULL,
    "firstAt" TIMESTAMP(3),
    "lastAt" TIMESTAMP(3),
    "kinds" JSONB NOT NULL,

    CONSTRAINT "AccessHistoryTombstone_pkey" PRIMARY KEY ("id")
);


-- AuditEvent: no delete, no truncate. An update only when a referenced user, facility, patient or organisation is
-- deleted (their ON DELETE SET NULL): those columns may become NULL; nothing else may change.
CREATE OR REPLACE FUNCTION "audit_event_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(NEW) - 'userId' - 'facilityId' - 'patientId' - 'organizationId') = (to_jsonb(OLD) - 'userId' - 'facilityId' - 'patientId' - 'organizationId')
     AND (NEW."userId" IS NULL OR NEW."userId" = OLD."userId")
     AND (NEW."facilityId" IS NULL OR NEW."facilityId" = OLD."facilityId")
     AND (NEW."patientId" IS NULL OR NEW."patientId" = OLD."patientId")
     AND (NEW."organizationId" IS NULL OR NEW."organizationId" = OLD."organizationId") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'AuditEvent is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "AuditEvent_append_only" BEFORE UPDATE OR DELETE ON "AuditEvent" FOR EACH ROW EXECUTE FUNCTION "audit_event_append_only"();
CREATE TRIGGER "AuditEvent_no_truncate" BEFORE TRUNCATE ON "AuditEvent" FOR EACH STATEMENT EXECUTE FUNCTION "audit_event_append_only"();

-- PersonAccessLogEntry: no truncate. An update only re-points the entry to another person (a merge of two records of
-- the same human); nothing else may change. A delete only inside an account closure's erasure, which sets
-- aarogya.erasure for its own transaction and keeps an AccessHistoryTombstone (src/lib/person/closure.ts).
CREATE OR REPLACE FUNCTION "person_access_log_append_only"() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (to_jsonb(NEW) - 'personId') = (to_jsonb(OLD) - 'personId') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND current_setting('aarogya.erasure', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'PersonAccessLogEntry is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PersonAccessLogEntry_append_only" BEFORE UPDATE OR DELETE ON "PersonAccessLogEntry" FOR EACH ROW EXECUTE FUNCTION "person_access_log_append_only"();
CREATE TRIGGER "PersonAccessLogEntry_no_truncate" BEFORE TRUNCATE ON "PersonAccessLogEntry" FOR EACH STATEMENT EXECUTE FUNCTION "person_access_log_append_only"();
