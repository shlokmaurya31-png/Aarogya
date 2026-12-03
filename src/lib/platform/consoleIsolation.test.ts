import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Console 2 (docs/PLATFORM_CONSOLE_DESIGN.md §8): the console reads aggregates. No console page, console API route or
 * console library file touches a clinical or person table, except: the rollup job (metrics/definitions.ts, server-side
 * counts), the patient support lookup (operations.ts, as before), and account status for the demo-account alert and the
 * failed sign-in list (demoGuard.ts; lib/auth).
 */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const DIRS = ["src/app/console", "src/app/api/console", "src/components/console", "src/lib/platform"];
const ALLOWED = new Set(["src/lib/platform/metrics/definitions.ts", "src/lib/platform/metrics/definitionsCc.ts", "src/lib/platform/operations.ts", "src/lib/platform/demoGuard.ts"]);
const FORBIDDEN = ["person", "personAccount", "personContact", "personDocument", "personPatientLink", "patient", "encounter", "admission", "labOrder", "labResult", "medicationOrder", "clinicalDocument", "documentProcessing", "documentProcessingStep", "extractedFact", "extractedText", "aiInteraction", "recordShare", "household", "householdMember", "appointment", "invoice", "personConsent", "personAccessLogEntry"];
function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(path.join(ROOT, dir))) {
    const p = path.join(dir, f);
    if (statSync(path.join(ROOT, p)).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

describe("the console reads aggregates, not clinical or person tables", () => {
  const all = DIRS.flatMap((d) => files(d));
  it("covers the console's code", () => expect(all.length).toBeGreaterThan(40));
  it("no console file but the listed ones uses a clinical or person model", () => {
    const re = new RegExp(`\\b(prisma|tx)\\.(${FORBIDDEN.join("|")})\\.`, "g");
    const bad = all.filter((f) => !ALLOWED.has(f)).flatMap((f) => [...readFileSync(path.join(ROOT, f), "utf8").matchAll(re)].map((m) => `${f}: ${m[0]}`));
    expect(bad).toEqual([]);
  });
  it("no console file runs raw SQL except the rollup job, the system-health size query and the internals catalogue reads (internals.ts: pg_stat_* and _prisma_migrations only)", () => {
    const bad = all.filter((f) => !ALLOWED.has(f) && f !== "src/lib/platform/views.ts" && f !== "src/lib/platform/internals.ts" && /\$queryRaw/.test(readFileSync(path.join(ROOT, f), "utf8")));
    expect(bad).toEqual([]);
  });
  it("internals.ts reads only Postgres catalogues and _prisma_migrations: it names no application table in SQL", () => {
    const src = readFileSync(path.join(ROOT, "src/lib/platform/internals.ts"), "utf8");
    expect(src.match(/(FROM|JOIN)\s+"[A-Z]\w*"/g) ?? []).toEqual([]);
  });
});
