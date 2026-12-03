import { prisma } from "@/lib/db";
import { emitDomainEvent } from "@/lib/events/emit";
import { hourOf } from "./rollup";

/**
 * Console 2 (§10): the tick asks for a rollup at most once an hour, as a MetricsRollupRequested event on the BULK
 * lane (after live events); the metrics-rollup consumer does the work. The hour is the aggregate id, so the request
 * for an hour is made once however many ticks run in it.
 */
export async function requestMetricsRollup(now = new Date()): Promise<boolean> {
  const hour = hourOf(now).start.toISOString();
  return prisma.$transaction(async (tx) => {
    const seen = await tx.domainEventOutbox.findFirst({ where: { eventType: "MetricsRollupRequested", aggregateId: hour }, select: { id: true } });
    if (seen) return false;
    await emitDomainEvent(tx, { type: "MetricsRollupRequested", aggregateType: "PLATFORM_METRICS", aggregateId: hour, payload: { hour } });
    return true;
  });
}
