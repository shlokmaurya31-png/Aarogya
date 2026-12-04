/**
 * Security wave 2 — npm run keys:rotate:check: the signing keys' versions, the rotation window, and which versions live
 * sessions use (docs/RUNBOOK.md §5). Exits 1 if a current key isn't configured. Prints no key material.
 */
import { prisma } from "../src/lib/db";
import { rotationReport } from "../src/lib/auth/keyRotation";

async function main() {
  const r = await rotationReport();
  console.log(JSON.stringify(r, null, 2));
  process.exitCode = r.ok ? 0 : 1;
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e instanceof Error ? e.message : e); await prisma.$disconnect(); process.exit(1); });
