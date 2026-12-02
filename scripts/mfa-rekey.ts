/**
 * RAG Phase 8b, decision 2a — npm run mfa:rekey [-- --to <version>] [--batch <n>] [--dry-run]
 *
 * Moves every authenticator secret to MFA_ENCRYPTION_KEY version --to (default: MFA_ENCRYPTION_KEY_VERSION), in
 * batches, safely (compare-and-set per row) and resumably (re-run it after an interruption; it carries on). The old
 * version's key, and AUTH_SECRET for legacy rows, must still be set while it runs. Prints counts only, never a key or
 * a secret. Remove an old key only after a run reports "remaining 0" for the new version.
 */
import { rekeyMfaSecrets } from "../src/lib/auth/mfaRekey";
import { currentMfaKeyVersion } from "../src/lib/auth/mfaKeys";
import { prisma } from "../src/lib/db";

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const to = Number(arg("to") ?? currentMfaKeyVersion());
  if (!Number.isInteger(to) || to < 1) throw new Error("--to must be a key version of 1 or more.");
  const dryRun = process.argv.includes("--dry-run");
  const maxBatches = arg("max-batches") ? Number(arg("max-batches")) : undefined;
  const r = await rekeyMfaSecrets({ to, batchSize: Number(arg("batch") ?? 100), dryRun, maxBatches });
  console.log(`mfa:rekey${dryRun ? " (dry run: nothing written)" : ""} → version ${to}: ${r.scanned} scanned, ${r.moved} ${dryRun ? "would move" : "moved"}, ${r.skipped} skipped (changed meanwhile), ${r.batches} batch(es); remaining not on version ${to}: ${r.remaining}`);
  if (!dryRun && r.remaining > 0) process.exitCode = 3; // run again
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; }).finally(() => prisma.$disconnect());
