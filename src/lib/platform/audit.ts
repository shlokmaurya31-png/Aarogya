import type { PlatformRole, Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { emitDomainEvent } from "@/lib/events/emit";

/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §3): every console action is one PlatformAuditLog row (append-only:
 * a database trigger refuses update and delete, for everyone) and one PlatformActionRecorded event, in the same
 * transaction as the change. The reason stays in the log, never in the event. No clinical text anywhere.
 */
export type ConsoleOutcome = "DONE" | "REQUESTED" | "APPROVED" | "CANCELLED" | "REFUSED" | "FAILED";
type Tx = Prisma.TransactionClient | typeof prisma;

export interface ConsoleActionRecord {
  actor: { userId: string; role: PlatformRole } | null;
  action: string;
  targetType?: string;
  targetId?: string;
  reason?: string;
  outcome: ConsoleOutcome;
}

/** The audit row of an action (callers emit its event in the same transaction: consoleEvent). */
export async function writeAuditRow(tx: Tx, r: ConsoleActionRecord): Promise<string> {
  const row = await tx.platformAuditLog.create({
    data: { actorUserId: r.actor?.userId ?? null, actorRole: r.actor?.role ?? null, action: r.action, targetType: r.targetType ?? null, targetId: r.targetId ?? null, reason: r.reason?.slice(0, 500) ?? null, outcome: r.outcome },
    select: { id: true },
  });
  return row.id;
}

/** The PlatformActionRecorded event of an audit row (identifiers and outcome; never the reason). */
export function consoleEvent(auditId: string, r: ConsoleActionRecord) {
  return {
    type: "PlatformActionRecorded", aggregateId: auditId, actorUserId: r.actor?.userId,
    payload: { action: r.action.slice(0, 80), ...(r.targetType ? { targetType: r.targetType.slice(0, 40) } : {}), ...(r.targetId ? { targetId: r.targetId } : {}), outcome: r.outcome },
  };
}

export async function recordConsoleAction(tx: Tx, r: ConsoleActionRecord): Promise<void> {
  await emitDomainEvent(tx, { ...consoleEvent(await writeAuditRow(tx, r), r), type: "PlatformActionRecorded" });
}

/** An action in its own transaction: the change, its log row and its event together. */
export async function consoleAction<T>(r: Omit<ConsoleActionRecord, "outcome"> & { outcome?: ConsoleOutcome }, change: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const out = await change(tx);
    await recordConsoleAction(tx, { ...r, outcome: r.outcome ?? "DONE" });
    return out;
  });
}
