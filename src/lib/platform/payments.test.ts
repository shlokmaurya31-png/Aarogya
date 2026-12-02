import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md §5.11): the console never moves money. Payments go to each
 * hospital's own account. No console file imports a payment, refund, gateway or billing-write module, and none writes
 * a payment table; it only reads whether a hospital's gateway is connected.
 */
const ROOT = path.resolve(__dirname, "..", "..", "..");
const DIRS = ["src/lib/platform", "src/app/console", "src/app/api/console", "src/components/console"];
function files(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(path.join(ROOT, dir))) {
    const p = path.join(dir, f);
    if (statSync(path.join(ROOT, p)).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f)) out.push(p);
  }
  return out;
}

describe("the console never moves money", () => {
  const all = DIRS.flatMap((d) => files(d));
  it("covers the console's code", () => expect(all.length).toBeGreaterThan(20));
  it("imports no payment, refund, gateway or billing module", () => {
    const bad = all.filter((f) => /from\s+["'][^"']*(payment|refund|razorpay|gateway|billing|settlement|payout)[^"']*["']/i.test(readFileSync(path.join(ROOT, f), "utf8")));
    expect(bad).toEqual([]);
  });
  it("writes no payment, refund, invoice or gateway table (reading a gateway's connected state is all)", () => {
    const write = /\.(payment\w*|refund\w*|invoice\w*|facilityPaymentGateway|paymentAttempt\w*|ledger\w*)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/i;
    expect(all.filter((f) => write.test(readFileSync(path.join(ROOT, f), "utf8")))).toEqual([]);
  });
});
