import { describe, expect, it } from "vitest";
import { runPhase8, type Runner } from "./phase8Plan";

const recorder = (codes: Record<string, number> = {}) => {
  const ran: string[] = [];
  const run: Runner = async (cmd) => { const c = cmd.join(" "); ran.push(c); return { code: Object.entries(codes).find(([k]) => c.includes(k))?.[1] ?? 0, output: `ran ${c}` }; };
  return { ran, run };
};

describe("phase8:real: the six steps, in order, stopping at the first that doesn't pass", () => {
  it("mock transport: contract on its mock, eval and tokens on the mocks; the held-out split NEVER runs", async () => {
    const { ran, run } = recorder();
    const r = await runPhase8({ transport: "mock", env: {}, run });
    expect(r.map((x) => x.status)).toEqual(["PASS", "PASS", "SKIPPED", "SKIPPED", "PASS", "SKIPPED"]);
    expect(ran).toEqual(["npm run provider:contract:real -- --mock", "npm run eval:rag", "npm run eval:rag:indic", "npm run bench:rag:tokens"]);
    expect(ran.join(" ")).not.toMatch(/phase8:sealed|eval-rag-sealed/);
  });
  it("real transport: the plan's order, the held-out split once, after the evaluations", async () => {
    const { ran, run } = recorder();
    const r = await runPhase8({ transport: "real", env: { PHASE8_VECTORS: "bge.json, e5.json" }, run });
    expect(r.every((x) => x.status === "PASS")).toBe(true);
    expect(ran).toEqual([
      "npm run provider:contract:real", "npm run eval:rag:real", "npm run eval:rag:indic",
      "npm run phase8:sealed",
      "npm run eval:rag:indic -- --vectors bge.json --vectors e5.json", "npm run bench:rag:tokens", "npm run eval:rag:indic",
    ]);
    expect(ran.filter((c) => c === "npm run phase8:sealed")).toHaveLength(1);
  });
  it("stops at the first failure: a failed contract means nothing else runs (and the held-out split isn't spent)", async () => {
    const { ran, run } = recorder({ "provider:contract:real": 1 });
    const r = await runPhase8({ transport: "real", env: {}, run });
    expect(r.map((x) => x.status)).toEqual(["FAIL", "NOT_RUN", "NOT_RUN", "NOT_RUN", "NOT_RUN", "NOT_RUN"]);
    expect(ran).toEqual(["npm run provider:contract:real"]);
  });
  it("a refused or pending step (exit 2: no key) stops the run as PENDING", async () => {
    const { run } = recorder({ "provider:contract:real": 2 });
    expect((await runPhase8({ transport: "real", env: {}, run })).map((x) => x.status)).toEqual(["PENDING", "NOT_RUN", "NOT_RUN", "NOT_RUN", "NOT_RUN", "NOT_RUN"]);
  });
  it("without the Mumbai vectors, step 4 is pending and the run stops after the held-out split", async () => {
    const { ran, run } = recorder();
    const r = await runPhase8({ transport: "real", env: {}, run });
    expect(r.map((x) => x.status)).toEqual(["PASS", "PASS", "PASS", "PENDING", "NOT_RUN", "NOT_RUN"]);
    expect(ran.at(-1)).toBe("npm run phase8:sealed");
  });
});
