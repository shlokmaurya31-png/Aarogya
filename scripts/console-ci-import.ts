/**
 * Command centre §18.7: import this machine's verify:all history (.verify-report/runs/<start>-<mode>/report.md) into
 * the engineering screen's tables, on the verify database (gateBootstrap's guard). CI posts the same to
 * /api/console/ci-import. Usage: npm run console:ci-import
 */
import "./lib/gateBootstrap";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { prisma } from "../src/lib/db";
import { importVerifyRun, parseVerifyReport } from "../src/lib/platform/engineering";

async function main() {
  const dir = path.join(process.cwd(), ".verify-report", "runs");
  let runs = 0, gates = 0;
  for (const d of existsSync(dir) ? readdirSync(dir) : []) {
    const f = path.join(dir, d, "report.md");
    if (!existsSync(f)) continue;
    const v = parseVerifyReport(d, readFileSync(f, "utf8"));
    if (!v) continue;
    const r = await importVerifyRun(v); runs += 1; gates += r.gates;
  }
  console.log(`imported ${runs} run(s), ${gates} gate result(s)`);
  await prisma.$disconnect();
}
main().catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
