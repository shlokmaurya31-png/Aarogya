import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Security wave 2: the static-analysis job stays in CI, pinned, and every waiver carries a reason, owner and date. */
const ROOT = path.resolve(__dirname, "..", "..");
const ci = readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
const waivers = JSON.parse(readFileSync(path.join(ROOT, "security/static-waivers.json"), "utf8")) as Record<string, { reason?: string; owner?: string; reviewBy?: string }[]>;

describe("static analysis in CI (semgrep, gitleaks, osv-scanner)", () => {
  it("runs all three from digest-pinned images, gitleaks over the full history, then the triage gate", () => {
    expect(ci).toMatch(/name: Static analysis/);
    for (const image of ["zricethezav/gitleaks@sha256:", "semgrep/semgrep@sha256:", "ghcr.io/google/osv-scanner@sha256:"]) expect(ci).toContain(image);
    expect(ci).toMatch(/fetch-depth: 0[\s\S]*gitleaks[\s\S]*--log-opts="--all"/);
    expect(ci).toContain("node scripts/check-static-findings.mjs");
  });
  it("every waiver has a reason, an owner and a review date", () => {
    for (const w of [...waivers.gitleaks, ...waivers.semgrep, ...waivers.osv]) {
      expect(w.reason && w.reason.length > 20, JSON.stringify(w)).toBe(true);
      expect(w.owner).toBeTruthy();
      expect(w.reviewBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
