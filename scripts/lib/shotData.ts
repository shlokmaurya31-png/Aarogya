/**
 * Command centre (local tooling): what the PR screenshots need on the verify database: an hourly rollup, a dead
 * letter for the event explorer, and one report per template. Synthetic data only; refuses anything but aarogya_verify.
 */
import "./gateBootstrap";
import { prisma } from "../../src/lib/db";
import { rollupRecent } from "../../src/lib/platform/metrics/rollup";
import { generateReport } from "../../src/lib/platform/reports/service";
import { parseRange } from "../../src/lib/platform/metrics/query";
import { TEMPLATES, type TemplateId } from "../../src/lib/platform/reports/templates";
import { writeAuditRow, consoleEvent } from "../../src/lib/platform/audit";
import { emitDomainEvent } from "../../src/lib/events/emit";

async function main() {
  await rollupRecent(new Date());
  await prisma.$transaction(async (tx) => { const id = await writeAuditRow(tx, { actor: null, action: "shots.dead-letter", outcome: "DONE" }); await emitDomainEvent(tx, { ...consoleEvent(id, { actor: null, action: "shots.dead-letter", outcome: "DONE" }), type: "PlatformActionRecorded" }); await tx.domainEventOutbox.updateMany({ where: { aggregateId: id }, data: { status: "DEAD_LETTER", lastErrorCode: "CONSUMER_TIMEOUT", attemptCount: 8 } }); });
  const org = await prisma.organization.findFirstOrThrow({ where: { facilities: { some: {} } }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
  const ids: Record<string, string> = {};
  for (const t of Object.keys(TEMPLATES) as TemplateId[]) ids[t] = (await generateReport(null, t, parseRange({ range: "30d" }), t === "HOSPITAL_OPERATIONS" ? { organizationId: org.id } : {})).id;
  console.log(JSON.stringify({ org, reports: ids }));
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
