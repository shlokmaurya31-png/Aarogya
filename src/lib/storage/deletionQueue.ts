import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { recordAuditEvent } from "@/lib/auth/audit";
import { getStorageAdapter } from "./index";

/**
 * Security wave 1: stored objects an erasure removes are queued, deleted now if the store answers, and otherwise retried
 * by the tick with backoff (1, 2, 4 … minutes, at most a day). The 5th failed try raises one audited alert
 * (storage.deletionFailing, with a hash of the reference only). Nothing is silently dropped.
 */
export const ALERT_AFTER_ATTEMPTS = 5;
type Tx = Prisma.TransactionClient;

export async function queueObjectDeletions(tx: Tx, refs: string[], reason: string): Promise<void> {
  const unique = [...new Set(refs.filter(Boolean))];
  if (unique.length) await tx.pendingObjectDeletion.createMany({ data: unique.map((storageRef) => ({ storageRef, reason })), skipDuplicates: true });
}

/** Tries the due deletions (or only `refs`); returns how many were deleted and how many still wait. */
export async function drainObjectDeletions(opts: { now?: Date; refs?: string[]; batch?: number } = {}): Promise<{ deleted: number; waiting: number }> {
  const now = opts.now ?? new Date();
  const due = await prisma.pendingObjectDeletion.findMany({ where: opts.refs ? { storageRef: { in: opts.refs } } : { nextAttemptAt: { lte: now } }, take: opts.batch ?? 100, orderBy: { nextAttemptAt: "asc" } });
  const storage = getStorageAdapter();
  let deleted = 0;
  for (const d of due) {
    try {
      await storage.delete(d.storageRef);
      await prisma.pendingObjectDeletion.delete({ where: { id: d.id } });
      deleted += 1;
    } catch (err) {
      const attempts = d.attempts + 1;
      const backoff = Math.min(24 * 60, 2 ** (attempts - 1)) * 60_000;
      const alert = attempts >= ALERT_AFTER_ATTEMPTS && !d.alertedAt;
      await prisma.pendingObjectDeletion.update({ where: { id: d.id }, data: { attempts, nextAttemptAt: new Date(now.getTime() + backoff), lastErrorKind: err instanceof Error ? err.name.slice(0, 60) : "Error", ...(alert ? { alertedAt: now } : {}) } });
      if (alert) await recordAuditEvent("storage.deletionFailing", null, { reason: d.reason, attempts, ref: createHash("sha256").update(d.storageRef).digest("hex").slice(0, 16) });
    }
  }
  const waiting = await prisma.pendingObjectDeletion.count();
  return { deleted, waiting };
}
