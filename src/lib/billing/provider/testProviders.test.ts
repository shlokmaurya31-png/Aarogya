import { afterEach, describe, expect, it, vi } from "vitest";
import { getProvider, testProvidersAllowed } from "./index";

/** The FAKE and NONE providers exist for tests only: refused in production, and outside it unless explicitly allowed. */
describe("test billing providers", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("refuses FAKE in production, even with the test flag", () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("BILLING_TEST_PROVIDERS", "1");
    expect(testProvidersAllowed()).toBe(false);
    expect(() => getProvider("FAKE")).toThrow();
  });
  it("refuses FAKE outside production without the explicit flag", () => {
    vi.stubEnv("NODE_ENV", "development"); vi.stubEnv("BILLING_TEST_PROVIDERS", "");
    expect(testProvidersAllowed()).toBe(false);
    expect(() => getProvider("FAKE")).toThrow();
  });
  it("allows FAKE outside production with the flag", () => {
    vi.stubEnv("NODE_ENV", "test"); vi.stubEnv("BILLING_TEST_PROVIDERS", "1");
    expect(testProvidersAllowed()).toBe(true);
    expect(getProvider("FAKE").kind).toBe("FAKE");
  });
});
