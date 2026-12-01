-- Platform console (docs/PLATFORM_CONSOLE_DESIGN.md). Additive: new types, tables and triggers; no existing row changes.
-- A non-patient account locked by platform staff.
ALTER TABLE "User" ADD COLUMN "lockedAt" TIMESTAMP(3);

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('PLATFORM_OWNER', 'PLATFORM_ADMIN', 'PLATFORM_SUPPORT', 'PLATFORM_VIEWER');

-- CreateEnum
CREATE TYPE "PlatformActionStatus" AS ENUM ('PENDING', 'EXECUTED', 'CANCELLED', 'FAILED');

-- CreateTable
CREATE TABLE "PlatformMember" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "PlatformRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByUserId" TEXT,
    "removedAt" TIMESTAMP(3),
    "failedSignIns" INTEGER NOT NULL DEFAULT 0,
    "failedWindowAt" TIMESTAMP(3),
    "lockedUntil" TIMESTAMP(3),

    CONSTRAINT "PlatformMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformAuditLog" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorUserId" TEXT,
    "actorRole" "PlatformRole",
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "reason" TEXT,
    "outcome" TEXT NOT NULL,

    CONSTRAINT "PlatformAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformPendingAction" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "executeAfter" TIMESTAMP(3),
    "status" "PlatformActionStatus" NOT NULL DEFAULT 'PENDING',
    "decidedByUserId" TEXT,
    "decidedAt" TIMESTAMP(3),
    "executedAt" TIMESTAMP(3),
    "failure" TEXT,

    CONSTRAINT "PlatformPendingAction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformSwitch" (
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedByUserId" TEXT,

    CONSTRAINT "PlatformSwitch_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "PlatformIncident" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "declaredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "declaredByUserId" TEXT NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "PlatformIncident_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlatformIncidentEntry" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "authorUserId" TEXT NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "PlatformIncidentEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PlatformMember_userId_key" ON "PlatformMember"("userId");

-- CreateIndex
CREATE INDEX "PlatformMember_role_removedAt_idx" ON "PlatformMember"("role", "removedAt");

-- CreateIndex
CREATE INDEX "PlatformAuditLog_at_idx" ON "PlatformAuditLog"("at");

-- CreateIndex
CREATE INDEX "PlatformAuditLog_actorUserId_at_idx" ON "PlatformAuditLog"("actorUserId", "at");

-- CreateIndex
CREATE INDEX "PlatformAuditLog_action_at_idx" ON "PlatformAuditLog"("action", "at");

-- CreateIndex
CREATE INDEX "PlatformPendingAction_status_executeAfter_idx" ON "PlatformPendingAction"("status", "executeAfter");

-- CreateIndex
CREATE INDEX "PlatformIncident_status_declaredAt_idx" ON "PlatformIncident"("status", "declaredAt");

-- CreateIndex
CREATE INDEX "PlatformIncidentEntry_incidentId_at_idx" ON "PlatformIncidentEntry"("incidentId", "at");

-- AddForeignKey
ALTER TABLE "PlatformMember" ADD CONSTRAINT "PlatformMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformIncidentEntry" ADD CONSTRAINT "PlatformIncidentEntry_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "PlatformIncident"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- The platform audit log is append-only for everyone, owners included: no update, no delete.
CREATE FUNCTION "platform_audit_log_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'PlatformAuditLog is append-only (% refused)', TG_OP;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PlatformAuditLog_append_only" BEFORE UPDATE OR DELETE ON "PlatformAuditLog" FOR EACH ROW EXECUTE FUNCTION "platform_audit_log_append_only"();
CREATE TRIGGER "PlatformAuditLog_no_truncate" BEFORE TRUNCATE ON "PlatformAuditLog" FOR EACH STATEMENT EXECUTE FUNCTION "platform_audit_log_append_only"();

-- A console role only on an AAROGYA_ADMIN account: never a hospital staff or patient account.
CREATE FUNCTION "platform_member_account_check"() RETURNS trigger AS $$
BEGIN
  IF (SELECT "role"::text FROM "User" WHERE "id" = NEW."userId") IS DISTINCT FROM 'AAROGYA_ADMIN' THEN
    RAISE EXCEPTION 'PlatformMember: only an AAROGYA_ADMIN account may hold a console role';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PlatformMember_account_check" BEFORE INSERT OR UPDATE OF "userId" ON "PlatformMember" FOR EACH ROW EXECUTE FUNCTION "platform_member_account_check"();
