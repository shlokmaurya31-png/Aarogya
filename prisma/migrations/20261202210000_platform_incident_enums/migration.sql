-- Platform console: an incident's severity and status as enums (verify-postgres-schema-constraints: no status-like
-- text column). The cast refuses any value outside the enum rather than guessing one.
CREATE TYPE "PlatformIncidentSeverity" AS ENUM ('SEV1', 'SEV2', 'SEV3');
CREATE TYPE "PlatformIncidentStatus" AS ENUM ('OPEN', 'RESOLVED');
ALTER TABLE "PlatformIncident" ALTER COLUMN "severity" TYPE "PlatformIncidentSeverity" USING "severity"::"PlatformIncidentSeverity";
ALTER TABLE "PlatformIncident" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "PlatformIncident" ALTER COLUMN "status" TYPE "PlatformIncidentStatus" USING "status"::"PlatformIncidentStatus";
ALTER TABLE "PlatformIncident" ALTER COLUMN "status" SET DEFAULT 'OPEN';
