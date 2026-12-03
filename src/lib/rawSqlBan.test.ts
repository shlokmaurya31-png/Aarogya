import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Raw SQL is built in one place only (src/lib/sqlSafe.ts): elsewhere `Prisma.raw` takes a plain string literal, never a
 * variable or a template with `${…}`, and the `$…RawUnsafe` calls aren't used at all. Values go in as bound parameters
 * (with a `::"Enum"` cast where the column is an enum); identifiers go through sqlIdent with an allow-list.
 */
const ROOT = path.resolve(__dirname, "../..");
const ALLOWED = new Set(["src/lib/sqlSafe.ts"]);
function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(path.join(ROOT, dir))) {
    const p = path.join(dir, f);
    if (statSync(path.join(ROOT, p)).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

describe("raw SQL is never built from strings", () => {
  const all = files("src").filter((f) => !ALLOWED.has(f));
  it("Prisma.raw takes only a plain string literal", () => {
    const bad: string[] = [];
    for (const f of all) {
      const s = readFileSync(path.join(ROOT, f), "utf8");
      for (const m of s.matchAll(/Prisma\.raw\(\s*([^)]*)/g)) {
        const arg = m[1].trim();
        const plain = /^"[^"$\\]*"$/.test(arg) || /^'[^'$\\]*'$/.test(arg) || /^`[^`$]*`$/.test(arg);
        if (!plain) bad.push(`${f}: Prisma.raw(${arg.slice(0, 50)})`);
      }
    }
    expect(bad).toEqual([]);
  });
  it("no $queryRawUnsafe or $executeRawUnsafe in application code", () => {
    const bad = all.filter((f) => /\$(queryRawUnsafe|executeRawUnsafe)\s*[(<]/.test(readFileSync(path.join(ROOT, f), "utf8")));
    expect(bad).toEqual([]);
  });
});
