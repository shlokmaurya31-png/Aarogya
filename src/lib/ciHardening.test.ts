import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Security wave 1: CI runs with least privilege and pinned dependencies. Every job declares its token permissions;
 * every action is pinned to a commit SHA; every container image (service or docker run) to a digest; Dependabot keeps
 * the actions current.
 */
const ROOT = path.resolve(__dirname, "../..");
const WF = path.join(ROOT, ".github/workflows");
const files = readdirSync(WF).filter((f) => /\.ya?ml$/.test(f));

describe("CI hardening", () => {
  it("every job declares permissions", () => {
    const missing: string[] = [];
    for (const f of files) {
      const s = readFileSync(path.join(WF, f), "utf8");
      const jobs = s.slice(s.indexOf("\njobs:")).split("\n").filter((l) => /^ {2}[a-z0-9_-]+:\s*$/.test(l)).map((l) => l.trim().slice(0, -1));
      for (const j of jobs) {
        const start = s.indexOf(`\n  ${j}:`);
        const next = s.slice(start + 1).search(/\n {2}[a-z0-9_-]+:\s*\n/);
        const body = next === -1 ? s.slice(start) : s.slice(start, start + 1 + next);
        if (!/\n {4}permissions:/.test(body)) missing.push(`${f}:${j}`);
      }
    }
    expect(missing).toEqual([]);
  });
  it("every action is pinned to a commit SHA", () => {
    const loose = files.flatMap((f) => [...readFileSync(path.join(WF, f), "utf8").matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]).filter((u) => !/@[0-9a-f]{40}$/.test(u)).map((u) => `${f}: ${u}`));
    expect(loose).toEqual([]);
  });
  it("every service image, and the ZAP image, is pinned to a digest", () => {
    const loose = files.flatMap((f) => [...readFileSync(path.join(WF, f), "utf8").matchAll(/image:\s*([^\s#]+)/g)].map((m) => m[1]).filter((i) => !/@sha256:[0-9a-f]{64}$/.test(i)).map((i) => `${f}: ${i}`));
    const zap = readFileSync(path.join(ROOT, "scripts/zap-baseline.ts"), "utf8").match(/const IMAGE = "([^"]+)"/)?.[1] ?? "";
    if (!/@sha256:[0-9a-f]{64}$/.test(zap)) loose.push(`zap-baseline: ${zap}`);
    expect(loose).toEqual([]);
  });
  it("Dependabot watches the GitHub Actions", () => {
    const p = path.join(ROOT, ".github/dependabot.yml");
    expect(existsSync(p) && /package-ecosystem:\s*"?github-actions"?/.test(readFileSync(p, "utf8"))).toBe(true);
  });
});
