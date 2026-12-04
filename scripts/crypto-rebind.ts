/**
 * Security wave 2 — bind every stored field-encrypted value to its row (docs/RUNBOOK.md §5):
 *
 *   npm run crypto:rebind -- --dry-run            how many values are still in the old format
 *   npm run crypto:rebind -- [--batch 200]        re-seal them (resumable: run again after any stop)
 *   npm run crypto:rebind:check                   exits 1 while any remain; then set FIELD_AAD_REQUIRED=1
 */
import { prisma } from "../src/lib/db";
import { countUnbound, rebindFieldEncryption } from "../src/lib/crypto/rebind";

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--check")) {
    const left = await countUnbound();
    const total = Object.values(left).reduce((a, b) => a + b, 0);
    console.log(JSON.stringify({ unbound: left, total }));
    process.exitCode = total ? 1 : 0;
  } else {
    const i = args.indexOf("--batch");
    console.log(JSON.stringify(await rebindFieldEncryption({ dryRun: args.includes("--dry-run"), batch: i >= 0 ? Number(args[i + 1]) : undefined })));
  }
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e instanceof Error ? e.message : e); await prisma.$disconnect(); process.exit(1); });
