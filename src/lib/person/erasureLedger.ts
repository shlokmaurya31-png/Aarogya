import { createHmac } from "node:crypto";
import { prisma } from "@/lib/db";
import { recordAuditEvent } from "@/lib/auth/audit";
import { purposeKey } from "@/lib/auth/keys";

/**
 * The erasure ledger (DeletionLedgerEntry, security wave 1). A database restore brings back the rows an erasure removed,
 * so the ledger is exported from the live database (npm run erasure:export: after each erasure batch, and before any
 * restore) and replayed against the restored one before it serves traffic (npm run erasure:replay <file>).
 *
 * Security wave 2: the export holds no personal data: per erasure, a keyed reference (an HMAC of the internal id, with a
 * key of its own derived from AUTH_SECRET), the kind, the time and the object count. The file alone identifies no one;
 * the replay finds each person again by computing the same reference over the restored database.
 */
export type LedgerExportEntry = { ref: string; at: string; kind: string; objectCount: number };
export const LEDGER_EXPORT_VERSION = 2;
export const ledgerRef = (personId: string) => createHmac("sha256", purposeKey("erasure-ledger")).update(personId).digest("hex");

export async function exportLedger(): Promise<{ version: number; exportedAt: string; entries: LedgerExportEntry[] }> {
  const rows = await prisma.deletionLedgerEntry.findMany({ orderBy: { at: "asc" }, select: { at: true, kind: true, personId: true, objectCount: true } });
  return { version: LEDGER_EXPORT_VERSION, exportedAt: new Date().toISOString(), entries: rows.map((e) => ({ ref: ledgerRef(e.personId), at: e.at.toISOString(), kind: e.kind, objectCount: e.objectCount })) };
}

/**
 * After a restore: every person in the export who is back un-erased is closed and purged again now (their stored
 * objects are queued for deletion again by the purge). Idempotent: run twice, the second finds them already erased.
 */
export async function replayErasures(file: { entries: LedgerExportEntry[] }, now = new Date()): Promise<{ replayed: number; alreadyErased: number; missing: number }> {
  const want = new Set(file.entries.filter((e) => e.kind === "PERSON_ERASURE").map((e) => e.ref));
  const found = new Map<string, { id: string; purged: boolean; closedAt: Date | null }>();
  let cursor: string | undefined;
  for (;;) { // every person, by id, a batch at a time: compute the reference and keep the matches
    const batch = await prisma.person.findMany({ where: cursor ? { id: { gt: cursor } } : {}, orderBy: { id: "asc" }, take: 1000, select: { id: true, purgedAt: true, closedAt: true } });
    if (!batch.length) break;
    for (const p of batch) { const r = ledgerRef(p.id); if (want.has(r)) found.set(r, { id: p.id, purged: !!p.purgedAt, closedAt: p.closedAt }); }
    cursor = batch[batch.length - 1].id;
  }
  const out = { replayed: 0, alreadyErased: 0, missing: want.size - found.size };
  const { purgeClosedPersons } = await import("./closure");
  for (const p of found.values()) {
    if (p.purged) { out.alreadyErased += 1; continue; }
    await prisma.person.update({ where: { id: p.id }, data: { status: "CLOSED", closedAt: p.closedAt ?? now, purgeAfter: now } }); // a closed Person says when (Person_closed_check)
    out.replayed += 1;
  }
  if (out.replayed) await purgeClosedPersons({ now, batchSize: out.replayed + 50 });
  await recordAuditEvent("person.erasure.replayed", null, out);
  return out;
}
