import { describe, expect, it } from "vitest";
import { checkNewPassword } from "./passwordPolicy";

/** New passwords are checked against the bundled list of the 100,000 most used breached passwords (no network call). */
describe("breached-password list", () => {
  it.each(["q1w2e3r4t5y6", "111222tianya", "Liverpool2024!!", "Michelle2024!!"])("refuses %s (on the list, or a listed word with digits and symbols added)", (pw) => {
    expect(checkNewPassword(pw)).toMatch(/too common/);
  });
  it("still accepts a passphrase of unrelated words", () => {
    expect(checkNewPassword("tamarind monsoon ladder kite")).toBeNull();
  });
});
