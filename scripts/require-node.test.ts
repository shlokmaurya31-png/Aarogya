import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nodeVersionProblem, requiredMajor } from "./require-node.mjs";

const root = join(__dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const nvmrc = readFileSync(join(root, ".nvmrc"), "utf8");

describe("Node version pin", () => {
  it(".nvmrc names Node 24, and engines allows Node 24 only", () => {
    expect(requiredMajor(nvmrc)).toBe(24);
    expect(pkg.engines.node).toBe("24.x");
  });

  it("CI sets up the same major in every job", () => {
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    const versions = [...ci.matchAll(/node-version:\s*["']?([^\s"']+)/g)].map((m) => m[1]);
    expect(versions.length).toBeGreaterThan(0);
    expect(new Set(versions)).toEqual(new Set([String(requiredMajor(nvmrc))]));
  });

  it("every check script runs the guard first", () => {
    for (const name of ["test", "lint", "build", "verify:all", "verify:isolated", "e2e", "e2e:smoke"]) {
      expect(pkg.scripts[name], name).toMatch(/^node scripts\/require-node\.mjs && /);
    }
  });

  it("accepts the pinned major and refuses another with a message saying what to do", () => {
    expect(nodeVersionProblem("v24.23.0", 24)).toBeNull();
    for (const other of ["v25.8.2", "v22.13.0", "v26.0.0"]) {
      const msg = nodeVersionProblem(other, 24);
      expect(msg).toContain("Node 24 only");
      expect(msg).toContain(other);
      expect(msg).toContain("nvm use");
    }
  });

  it("reads .nvmrc forms", () => {
    expect(requiredMajor("24\n")).toBe(24);
    expect(requiredMajor("v24.11.0")).toBe(24);
    expect(() => requiredMajor("lts/*")).toThrow(/major version/);
  });
});
