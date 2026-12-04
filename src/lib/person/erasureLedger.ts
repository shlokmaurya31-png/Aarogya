import { prisma } from "@/lib/db";
import { recordAuditEvent } from "@/lib/auth/audit";

/**
 * Security wave 1: the erasure ledger (DeletionLedgerEntry). A database restore brings back the rows an erasure removed,
 * so before any restore the ledger is exported from the live database (npm run erasure:export), and after it the
 * erasures are re-applied (npm run erasure:replay <file>). An entry holds the person's internal id, the time and the object count: nothing else.
 */
export type LedgerEntry = { id: string; at: string; kind: string; personId: string; objectCount: number };

export async function exportLedger(): Promise<LedgerEntry[]> {
  return (await prisma.deletionLedgerEntry.findMany({ orderBy: { at: "asc" } })).map((e) => ({ id: e.id, at: e.at.toISOString(), kind: e.kind, personId: e.personId, objectCount: e.objectCount }));
}

/**
 * After a restore: every ledger entry whose person is back (not purged) is closed and purged again now (their stored
 * objects are queued for deletion again by the purge), and the ledger entries are restored too. Returns what it did.
 */
export async function replayErasures(entries: LedgerEntry[], now = new Date()): Promise<{ replayed: number; alreadyErased: number; missing: number }> {
  const out = { replayed: 0, alreadyErased: 0, missing: 0 };
  const { purgeClosedPersons } = await import("./closure");
  for (const e of entries) {
    if (e.kind !== "PERSON_ERASURE") continue;
    const p = await prisma.person.findUnique({ where: { id: e.personId }, select: { purgedAt: true } });
    if (!p) { out.missing += 1; continue; }
    if (p.purgedAt) { out.alreadyErased += 1; continue; }
    await prisma.person.update({ where: { id: e.personId }, data: { status: "CLOSED", purgeAfter: now } });
    out.replayed += 1;
  }
  if (out.replayed) await purgeClosedPersons({ now, batchSize: out.replayed + 50 });
  await recordAuditEvent("person.erasure.replayed", null, out);
  return out;
}
