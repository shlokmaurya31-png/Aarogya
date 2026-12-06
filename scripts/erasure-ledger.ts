/**
 * Security wave 1 — the erasure ledger around a backup restore (docs/BACKUP_AND_RECOVERY.md §5):
 *
 *   npm run erasure:export > erasure-ledger.json     from the LIVE database, before restoring
 *   npm run erasure:replay erasure-ledger.json       against the RESTORED database, before it serves traffic
 *
 * The file holds no personal data: keyed references (HMACs), kinds, times and object counts. Keep it outside the database.
 */
import { readFileSync } from "node:fs";
import { prisma } from "../src/lib/db";
import { exportLedger, replayErasures, type LedgerExportEntry } from "../src/lib/person/erasureLedger";

async function main() {
  const [cmd, file] = process.argv.slice(2);
  if (cmd === "export") {
    process.stdout.write(JSON.stringify(await exportLedger(), null, 2) + "\n");
  } else if (cmd === "replay" && file) {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { version?: number; entries?: LedgerExportEntry[] };
    if (parsed.version !== 2 || !Array.isArray(parsed.entries)) throw new Error("Not an erasure ledger export (version 2).");
    console.error(JSON.stringify(await replayErasures({ entries: parsed.entries })));
  } else {
    console.error("usage: erasure-ledger.ts export | replay <file>");
    process.exitCode = 2;
  }
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e instanceof Error ? e.message : e); await prisma.$disconnect(); process.exit(1); });
