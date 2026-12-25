import { prisma } from "@/lib/db";
import { recordAuditEvent } from "@/lib/auth/audit";
import { totpAad } from "./totp";
import { mfaKeyFor, openMfaSecret, sealWith } from "@/lib/auth/mfaKeys";

/**
 * RAG Phase 8b, decision 2a: move every authenticator secret (enabled and pending) to MFA_ENCRYPTION_KEY version `to`.
 *
 *   batches    `batchSize` rows at a time, in id order
 *   safe       each row is re-sealed and written with a compare-and-set (the same ciphertext and version it was read
 *              with): a row someone enrolled, removed or re-keyed meanwhile is left alone and picked up next pass
 *   resumable  nothing to remember: a re-run selects only rows not yet on `to`, so an interrupted run carries on
 *   dry run    counts what would move, writes nothing
 *
 * Never logs or returns a secret; the audit row has counts and versions only.
 */
export interface RekeyResult { scanned: number; moved: number; skipped: number; remaining: number; batches: number }

const notOn = (to: number) => ({
  OR: [
    { mfaTotpSecret: { not: null }, OR: [{ mfaTotpKeyVersion: null }, { mfaTotpKeyVersion: { not: to } }] },
    { mfaTotpPending: { not: null }, OR: [{ mfaTotpPendingKeyVersion: null }, { mfaTotpPendingKeyVersion: { not: to } }] },
  ],
});

export async function countNotOnVersion(to: number): Promise<number> {
  return prisma.user.count({ where: notOn(to) });
}

export async function rekeyMfaSecrets(opts: { to: number; batchSize?: number; dryRun?: boolean; maxBatches?: number; env?: Record<string, string | undefined> }): Promise<RekeyResult> {
  const env = opts.env ?? process.env;
  const target = mfaKeyFor(opts.to, env); // refuses an unconfigured target before touching anything
  const batchSize = Math.max(1, Math.min(1000, opts.batchSize ?? 100));
  const out: RekeyResult = { scanned: 0, moved: 0, skipped: 0, remaining: 0, batches: 0 };
  let after = "";
  for (;;) {
    if (opts.maxBatches !== undefined && out.batches >= opts.maxBatches) break;
    const rows = await prisma.user.findMany({
      where: { ...notOn(opts.to), id: { gt: after } }, orderBy: { id: "asc" }, take: batchSize,
      select: { id: true, mfaTotpSecret: true, mfaTotpKeyVersion: true, mfaTotpPending: true, mfaTotpPendingKeyVersion: true },
    });
    if (!rows.length) break;
    out.batches += 1;
    let moved = 0;
    for (const r of rows) {
      out.scanned += 1;
      const data: Record<string, unknown> = {};
      if (r.mfaTotpSecret && r.mfaTotpKeyVersion !== opts.to) { data.mfaTotpSecret = sealWith(openMfaSecret(r.mfaTotpSecret, r.mfaTotpKeyVersion, env, totpAad(r.id)), target, totpAad(r.id)); data.mfaTotpKeyVersion = opts.to; }
      if (r.mfaTotpPending && r.mfaTotpPendingKeyVersion !== opts.to) { data.mfaTotpPending = sealWith(openMfaSecret(r.mfaTotpPending, r.mfaTotpPendingKeyVersion, env, totpAad(r.id)), target, totpAad(r.id)); data.mfaTotpPendingKeyVersion = opts.to; }
      if (opts.dryRun) { moved += 1; continue; }
      const w = await prisma.user.updateMany({
        where: { id: r.id, mfaTotpSecret: r.mfaTotpSecret, mfaTotpKeyVersion: r.mfaTotpKeyVersion, mfaTotpPending: r.mfaTotpPending, mfaTotpPendingKeyVersion: r.mfaTotpPendingKeyVersion },
        data,
      });
      if (w.count === 1) moved += 1; else out.skipped += 1;
    }
    out.moved += moved;
    after = rows[rows.length - 1].id;
    if (!opts.dryRun) await recordAuditEvent("security.mfa.rekeyed", null, { toVersion: opts.to, moved, batch: out.batches });
  }
  out.remaining = await countNotOnVersion(opts.to);
  return out;
}
