/**
 * Security wave 1 — the erasure ledger around a backup restore (docs/BACKUP_AND_RECOVERY.md §5):
 *
 *   npm run erasure:export > erasure-ledger.json     from the LIVE database, before restoring
 *   npm run erasure:replay erasure-ledger.json       against the RESTORED database, before it serves traffic
 *
 * The file holds internal person ids, times and object counts only. Keep it with the restore's records; delete it after.
 */
import { readFileSync } from "node:fs";
import { prisma } from "../src/lib/db";
import { exportLedger, replayErasures, type LedgerEntry } from "../src/lib/person/erasureLedger";

async function main() {
  const [cmd, file] = process.argv.slice(2);
  if (cmd === "export") {
    process.stdout.write(JSON.stringify(await exportLedger(), null, 2) + "\n");
  } else if (cmd === "replay" && file) {
    const entries = JSON.parse(readFileSync(file, "utf8")) as LedgerEntry[];
    console.error(JSON.stringify(await replayErasures(entries)));
  } else {
    console.error("usage: erasure-ledger.ts export | replay <file>");
    process.exitCode = 2;
  }
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e instanceof Error ? e.message : e); await prisma.$disconnect(); process.exit(1); });
