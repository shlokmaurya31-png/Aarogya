import { describe, expect, it } from "vitest";
import { prefixOf } from "./rateLimitHits";

/** §18.5: only the key's prefix is kept: never an address, an account or an email. */
describe("rate-limit hit prefixes", () => {
  it.each([["login:priya@example.com", "login"], ["console:cmx7abc", "console"], ["priya@example.com", "other"], ["203.0.113.7", "other"], ["share-code:9876543210", "share-code"], ["", "other"]])("%s → %s", (k, p) => expect(prefixOf(k)).toBe(p));
});
