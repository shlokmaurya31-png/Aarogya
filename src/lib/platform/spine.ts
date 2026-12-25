import { prisma } from "@/lib/db";
import { emitDomainEvent } from "@/lib/events/emit";
import { retryDeadLetter } from "@/lib/events/replay";
import { loadActorMemberships } from "@/lib/auth/tenantContext";
import { ConsoleError, may, type ConsoleActor } from "./access";
import { consoleEvent, writeAuditRow, type ConsoleActionRecord } from "./audit";
import type { Filters, Range } from "./metrics/query";

/**
 * Command centre §18.3: the workflow spine, as the console sees it. Metadata only: event id, type and version,
 * aggregate type and id, lane, status, attempts, times and the error CODE. Never the payload, the error message, the
 * person or the actor. Counts by type and consumer come from the rollups; lists are live and capped.
 */
export const EVENT_STATUSES = ["PENDING", "PROCESSING", "PROCESSED", "RETRY", "DEAD_LETTER"] as const;
const EVENT_SELECT = { eventId: true, eventType: true, eventVersion: true, aggregateType: true, aggregateId: true, bulk: true, status: true, attemptCount: true, lastErrorCode: true, recordedAt: true, processedAt: true, nextAttemptAt: true } as const;

export async function eventList(q: { status?: string; type?: string; aggregateId?: string; take?: number }) {
  const where = {
    ...(q.status && (EVENT_STATUSES as readonly string[]).includes(q.status) ? { status: q.status as (typeof EVENT_STATUSES)[number] } : {}),
    ...(q.type ? { eventType: q.type.slice(0, 100) } : {}),
    ...(q.aggregateId ? { aggregateId: q.aggregateId.slice(0, 100) } : {}),
  };
  const events = await prisma.domainEventOutbox.findMany({ where, orderBy: [{ occurredAt: "desc" }, { seq: "desc" }], take: Math.min(q.take ?? 50, 100), select: EVENT_SELECT });
  const deliveries = events.length ? await prisma.domainEventDelivery.findMany({ where: { eventId: { in: events.map((e) => e.eventId) } }, select: { eventId: true, consumerName: true, status: true, attemptCount: true, lastErrorCode: true } }) : [];
  return events.map((e) => ({ ...e, deliveries: deliveries.filter((d) => d.eventId === e.eventId).map(({ eventId: _e, ...d }) => d) }));
}

/** System counts (§11: platform-operational numbers are not suppressed): a rollup metric summed by a key, raw. */
async function raw(metric: string, key: (d: Record<string, string>) => string | null, r: Range, top = 30) {
  const rows = await prisma.platformMetricDaily.findMany({ where: { metric, day: { gte: r.from, lte: r.to } }, select: { dims: true, value: true } });
  const by = new Map<string, number>();
  for (const x of rows) { const k = key(x.dims as Record<string, string>); if (k !== null) by.set(k, (by.get(k) ?? 0) + Number(x.value)); }
  return [...by].sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, value]) => ({ key: k, value }));
}
async function rawSeries(metric: string, r: Range, where: Record<string, string> = {}) {
  const rows = await prisma.platformMetricDaily.findMany({ where: { metric, day: { gte: r.from, lte: r.to } }, select: { day: true, dims: true, value: true } });
  const by = new Map<string, number>();
  for (let t = r.from.getTime(); t <= r.to.getTime(); t += 86_400_000) by.set(new Date(t).toISOString().slice(0, 10), 0);
  for (const x of rows) if (Object.entries(where).every(([k, v]) => (x.dims as Record<string, string>)[k] === v)) { const k = x.day.toISOString().slice(0, 10); by.set(k, (by.get(k) ?? 0) + Number(x.value)); }
  return [...by].map(([t, value]) => ({ t, value }));
}

export async function spineOverview(r: Range, _f: Filters = {}) {
  const [byType, byConsumer, failedByConsumer, perDay, deadPerDay, lanes, oldestLive, oldestBulk, dead] = await Promise.all([
    raw("spine.events", (d) => d.eventType, r, 25),
    raw("spine.deliveries", (d) => d.consumer, r, 40),
    raw("spine.deliveries", (d) => (d.status === "FAILED" || d.status === "DEAD_LETTER" ? d.consumer : null), r, 40),
    rawSeries("spine.events", r), rawSeries("spine.events", r, { status: "DEAD_LETTER" }),
    prisma.domainEventOutbox.groupBy({ by: ["bulk", "status"], where: { status: { in: ["PENDING", "RETRY", "PROCESSING"] } }, _count: { _all: true } }),
    prisma.domainEventOutbox.findFirst({ where: { status: { in: ["PENDING", "RETRY"] }, bulk: false }, orderBy: { seq: "asc" }, select: { recordedAt: true } }),
    prisma.domainEventOutbox.findFirst({ where: { status: { in: ["PENDING", "RETRY"] }, bulk: true }, orderBy: { seq: "asc" }, select: { recordedAt: true } }),
    prisma.domainEventOutbox.count({ where: { status: "DEAD_LETTER" } }),
  ]);
  const now = Date.now();
  return {
    byType, byConsumer, failedByConsumer, perDay, deadPerDay, dead,
    lanes: (["live", "bulk"] as const).map((lane) => ({ lane, waiting: lanes.filter((l) => l.bulk === (lane === "bulk")).reduce((a, l) => a + l._count._all, 0),
      oldestSeconds: Math.round((now - ((lane === "live" ? oldestLive : oldestBulk)?.recordedAt.getTime() ?? now)) / 1000) })),
  };
}

/** Per-consumer throughput by hour (the last 48 hours), from the hourly rollup. */
export async function consumerThroughput(hours = 48) {
  const rows = await prisma.platformMetricHourly.findMany({ where: { metric: "spine.throughput", hour: { gte: new Date(Date.now() - hours * 3_600_000) } }, select: { hour: true, dims: true, value: true } });
  const byConsumer = new Map<string, { processed: number; failed: number }>();
  const byHour = new Map<string, number>();
  for (const r of rows) {
    const d = r.dims as Record<string, string>, v = Number(r.value);
    const c = byConsumer.get(d.consumer) ?? { processed: 0, failed: 0 };
    if (d.status === "PROCESSED") c.processed += v; else if (d.status === "FAILED" || d.status === "DEAD_LETTER") c.failed += v;
    byConsumer.set(d.consumer, c);
    const h = r.hour.toISOString().slice(0, 13) + ":00";
    if (d.status === "PROCESSED") byHour.set(h, (byHour.get(h) ?? 0) + v);
  }
  return { consumers: [...byConsumer].map(([consumer, x]) => ({ consumer, ...x, perHour: Math.round((x.processed / hours) * 10) / 10 })).sort((a, b) => b.processed - a.processed), perHour: [...byHour].sort().map(([t, value]) => ({ t, value })) };
}

/** Retry a dead-lettered event (owner, admin or support; a typed reason): the spine's own retry (its audit), and the
 *  console's audit row with its event. */
export async function retryEvent(actor: ConsoleActor, eventId: string, reason: unknown) {
  if (!may(actor.role, "SUPPORT")) throw new ConsoleError(403, "ROLE", "Your console role can't retry events.");
  if (typeof reason !== "string" || reason.trim().length < 5) throw new ConsoleError(400, "REASON", "Give a reason (5 characters or more).");
  const m = await loadActorMemberships(actor.userId, "AAROGYA_ADMIN");
  const r = await retryDeadLetter(m, eventId, { reason: reason.trim().slice(0, 300) }).catch((err) => { throw new ConsoleError(400, "NOT_RETRYABLE", (err as Error).name === "BadRequestError" ? "Only a dead-lettered event can be retried." : "That event couldn't be retried."); });
  const rec: ConsoleActionRecord = { actor, action: "spine.retry", targetType: "DomainEvent", targetId: eventId, reason: reason.trim(), outcome: "DONE" };
  await prisma.$transaction(async (tx) => { await emitDomainEvent(tx, { ...consoleEvent(await writeAuditRow(tx, rec), rec), type: "PlatformActionRecorded" }); });
  return r;
}
