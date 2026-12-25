import { describe, expect, it } from "vitest";
import { isConsoleHost } from "./host";

/** §1 and command centre decision 7: ADMIN_HOST, one host or a comma-separated list; unset is off everywhere. */
describe("isConsoleHost", () => {
  it("is off when ADMIN_HOST is unset or empty", () => {
    expect(isConsoleHost("console.aarogya.internal", {})).toBe(false);
    expect(isConsoleHost("console.aarogya.internal", { ADMIN_HOST: " , " })).toBe(false);
  });
  it("matches one host, with any port unless the entry names one", () => {
    expect(isConsoleHost("console.aarogya.internal", { ADMIN_HOST: "console.aarogya.internal" })).toBe(true);
    expect(isConsoleHost("console.aarogya.internal:443", { ADMIN_HOST: "console.aarogya.internal" })).toBe(true);
    expect(isConsoleHost("127.0.0.1:3000", { ADMIN_HOST: "127.0.0.1:3001" })).toBe(false);
    expect(isConsoleHost("aarogya.app", { ADMIN_HOST: "console.aarogya.internal" })).toBe(false);
  });
  it("matches any entry of a list, and nothing else", () => {
    const env = { ADMIN_HOST: "127.0.0.1, console.localhost" };
    expect(isConsoleHost("127.0.0.1:3100", env)).toBe(true);
    expect(isConsoleHost("console.localhost:3100", env)).toBe(true);
    expect(isConsoleHost("localhost:3100", env)).toBe(false);
    expect(isConsoleHost("evil.console.localhost:3100", env)).toBe(false);
  });
});
