/**
 * Console 2 (docs/PLATFORM_CONSOLE_DESIGN.md §10) — npm run metrics:backfill -- --from <YYYY-MM-DD> [--to <YYYY-MM-DD>]
 *
 * Recomputes every daily rollup for each India day in the range, oldest first. Idempotent and resumable: re-running a
 * day replaces its rows with the same values. Reads the database it's pointed at (DATABASE_URL); writes only the
 * rollup tables.
 */
import { backfillDays } from "../src/lib/platform/metrics/rollup";
import { prisma } from "../src/lib/db";

const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const from = arg("from");
  if (!from || !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("Usage: npm run metrics:backfill -- --from YYYY-MM-DD [--to YYYY-MM-DD]");
  const to = arg("to") ? new Date(`${arg("to")}T23:59:59+05:30`) : new Date();
  const t0 = Date.now();
  const days = await backfillDays(new Date(`${from}T00:00:00+05:30`), to, (d) => process.stdout.write(`${new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10)} `));
  console.log(`\nmetrics:backfill: ${days} day(s) recomputed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; }).finally(() => prisma.$disconnect());
