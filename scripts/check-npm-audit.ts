/**
 * RAG Phase 7 (app-wide) — the dependency audit as a CI step: `npm audit --json`, failing on any high or critical
 * advisory that has no waiver in security/audit-waivers.json (each with a reason, an owner and a review date), and on
 * any waiver past its review date. Prints package names and severities only.
 *
 * Usage: npm run security:audit
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

type Waiver = { package: string; advisories?: string[]; severity: string; reason: string; owner: string; reviewBy: string };
const ROOT = path.resolve(__dirname, "..");
const waivers = (JSON.parse(readFileSync(path.join(ROOT, "security", "audit-waivers.json"), "utf8")) as { waivers: Waiver[] }).waivers;

let raw: string;
try { raw = execFileSync("npm", ["audit", "--json"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); }
catch (e) { raw = (e as { stdout?: string }).stdout ?? ""; } // npm audit exits 1 when it finds anything
const report = JSON.parse(raw) as { vulnerabilities?: Record<string, { severity: string }> };
const now = new Date();
const failures: string[] = [];
for (const w of waivers) if (!w.reason || !w.owner || !(new Date(w.reviewBy) > now)) failures.push(`waiver for ${w.package} is incomplete or past its review date (${w.reviewBy})`);
const covered = new Set(waivers.flatMap((w) => [w.package, ...(w.advisories ?? [])]));
const serious = Object.entries(report.vulnerabilities ?? {}).filter(([, v]) => v.severity === "high" || v.severity === "critical");
for (const [name, v] of serious) {
  if (covered.has(name)) console.log(`  waived: ${v.severity} ${name}`);
  else failures.push(`${v.severity} ${name}: no fix-or-waiver record`);
}
console.log(`npm audit: ${serious.length} high/critical, ${serious.filter(([n]) => covered.has(n)).length} waived`);
if (failures.length) { for (const f of failures) console.error(`FAIL — ${f}`); process.exit(1); }
console.log("PASS — every high or critical advisory is fixed or waived with a reason, an owner and a review date");
