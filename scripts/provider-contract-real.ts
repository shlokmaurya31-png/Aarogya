/**
 * npm run provider:contract:real [-- --mock]   (docs/PHASE8_REAL_PROVIDER_PLAN.md, step 1)
 *
 * One minimal synthetic request per request shape the app makes, to each configured provider, through the real SDKs
 * (src/lib/ai/contract/realContract.ts). PASS/FAIL per shape; never prints a key.
 *
 *   refuses   without REAL_PROVIDER_CONFIRM=yes, and whenever the real-data switch is on (the environment's, or the
 *             console's when its database is reachable)
 *   --mock    a local stand-in for each API (no network, no key): tests the harness itself
 *
 * Writes .verify-report/real/contract-<time>.md. Exit 0 all passed; 1 a shape failed; 2 refused or pending.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { contractRefusal, contractReport, runProviderContract, type Transport } from "../src/lib/ai/contract/realContract";

const ROOT = path.resolve(__dirname, "..");

export async function consoleRealDataOn(): Promise<boolean | null> {
  try {
    const { switchOn } = await import("../src/lib/platform/switches");
    return await switchOn("REAL_DATA");
  } catch {
    return null; // no database here: the environment's switch (off, checked above) is the one that governs
  }
}

async function main() {
  const transport: Transport = process.argv.includes("--mock") ? "mock" : "real";
  const refusal = contractRefusal(process.env, transport);
  if (refusal) { console.error(refusal); process.exitCode = 2; return; }
  if ((await consoleRealDataOn()) === true) { console.error("Refusing: the console's real-data switch is on. It must be off."); process.exitCode = 2; return; }
  const results = await runProviderContract({ transport });
  for (const r of results) console.log(`${r.status.padEnd(7)} ${r.provider.padEnd(9)} ${r.shape}  (${r.detail})`);
  const md = contractReport(results, transport);
  const out = path.join(ROOT, ".verify-report", "real");
  mkdirSync(out, { recursive: true });
  const file = path.join(out, `contract-${transport}-${new Date().toISOString().replace(/[:.]/g, "-")}.md`);
  writeFileSync(file, md);
  console.log(`\nreport: ${path.relative(ROOT, file)}`);
  process.exitCode = results.some((r) => r.status === "FAIL") ? 1 : 0;
  try { (await import("../src/lib/db")).prisma.$disconnect(); } catch { /* none */ }
}

if (require.main === module) main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exitCode = 1; });
