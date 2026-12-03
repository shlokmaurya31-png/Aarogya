import { describe, expect, it } from "vitest";
import { contractRefusal, runProviderContract } from "./realContract";

describe("the provider contract harness (real-API mode), tested on its mock transport", () => {
  it("refuses without REAL_PROVIDER_CONFIRM=yes, even on the mock transport", async () => {
    expect(contractRefusal({}, "mock")).toMatch(/REAL_PROVIDER_CONFIRM=yes/);
    expect(contractRefusal({ REAL_PROVIDER_CONFIRM: "true" }, "real")).toMatch(/REAL_PROVIDER_CONFIRM=yes/);
    await expect(runProviderContract({ transport: "mock", env: {} })).rejects.toThrow(/REAL_PROVIDER_CONFIRM/);
  });
  it("refuses while the real-data switch is on", async () => {
    expect(contractRefusal({ REAL_PROVIDER_CONFIRM: "yes", AI_REAL_DATA_ENABLED: "true" }, "mock")).toMatch(/real-data switch is on/);
    await expect(runProviderContract({ transport: "mock", env: { REAL_PROVIDER_CONFIRM: "yes", AI_REAL_DATA_ENABLED: "true" } })).rejects.toThrow(/real-data/);
  });
  it("real transport without a key is pending, and sends nothing", () => {
    expect(contractRefusal({ REAL_PROVIDER_CONFIRM: "yes" }, "real")).toMatch(/Pending: no ANTHROPIC_API_KEY/);
  });
  it("passes every shape on the mock transport: every record mode, the five document helpers, Voyage's three", async () => {
    const r = await runProviderContract({ transport: "mock", env: { REAL_PROVIDER_CONFIRM: "yes" } });
    expect(r.filter((x) => x.status !== "PASS")).toEqual([]);
    expect(r.filter((x) => x.shape.startsWith("record answer")).length).toBeGreaterThanOrEqual(7);
    expect(r.filter((x) => x.shape.startsWith("document helper"))).toHaveLength(5);
    expect(r.filter((x) => x.provider === "voyage")).toHaveLength(3);
  });
  it("never prints a key", async () => {
    // Built at runtime (as the secret scanner's own test does), so no key-shaped literal sits in the repository.
    const key = ["sk", "ant", "api03", "NOT-A-REAL-KEY", "0123456789"].join("-");
    const r = await runProviderContract({ transport: "mock", env: { REAL_PROVIDER_CONFIRM: "yes", ANTHROPIC_API_KEY: key, VOYAGE_API_KEY: ["pa", "NOT-A-REAL-KEY", "voyage"].join("-") } });
    expect(JSON.stringify(r)).not.toContain(key);
  });
});
