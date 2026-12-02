import { describe, expect, it } from "vitest";
import { checkNewPassword, MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./passwordPolicy";
import { hashPassword, needsRehash, SCRYPT_PARAMS, verifyPassword } from "./password";
import { scrypt, randomBytes } from "crypto";

describe("OWASP ASVS V2.1: the new-password policy", () => {
  it("V2.1.1/2.1.2: 12 to 128 characters, counted as characters (a Hindi or emoji password too)", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(12);
    expect(checkNewPassword("short-pw-11")).toMatch(/at least 12/);
    expect(checkNewPassword("river lantern copper")).toBeNull();
    expect(checkNewPassword("नदी दीपक तांबा")).toBeNull();
    expect(checkNewPassword("x".repeat(MAX_PASSWORD_LENGTH + 1) + "y")).toMatch(/at most 128/);
  });
  it("V2.1.3: runs of spaces collapse before counting", () => {
    expect(checkNewPassword("ab          cd")).toMatch(/at least 12/);
  });
  it("V2.1.7: a commonly breached password, with digits or symbols added, or letters swapped, is refused", () => {
    for (const p of ["password1234", "Password@123!", "P@ssw0rd2024!!", "qwerty123456", "iloveyou12345", "India@1234567", "123456789012"]) expect(checkNewPassword(p), p).toMatch(/too common|sequential|repeated/);
    expect(checkNewPassword("aaaaaaaaaaaaaa")).toMatch(/repeated/);
  });
  it("V2.1.7: the account's own email or name is refused", () => {
    expect(checkNewPassword("asha.patil.1990", { email: "asha.patil.1990@example.in" })).toMatch(/email/);
    expect(checkNewPassword("AshaPatilKumar", { names: ["Asha Patil Kumar"] })).toMatch(/name/);
  });
  it("V2.1.9: no composition rules (lower case words are fine)", () => {
    expect(checkNewPassword("correct horse battery staple")).toBeNull();
  });
  it("never echoes the password", () => {
    const pw = "Password@123!";
    expect(checkNewPassword(pw)).not.toContain(pw);
  });
});

describe("OWASP ASVS V2.4: password storage", () => {
  it("scrypt at N=2^15, r=8, p=3, a 128-bit salt and a 512-bit key, written into the hash", async () => {
    expect(SCRYPT_PARAMS).toMatchObject({ logN: 15, r: 8, p: 3, keyLength: 64, saltBytes: 16 });
    const h = await hashPassword("river lantern copper");
    expect(h).toMatch(/^scrypt\$15\$8\$3\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    expect(await verifyPassword("river lantern copper", h)).toBe(true);
    expect(await verifyPassword("river lantern coppers", h)).toBe(false);
    expect(needsRehash(h)).toBe(false);
    expect(await hashPassword("river lantern copper")).not.toBe(h);
  });
  it("a hash from before (salt:key at Node's defaults) still verifies and is marked for replacement", async () => {
    const salt = randomBytes(16).toString("hex");
    const key = await new Promise<Buffer>((res, rej) => scrypt("old password here", salt, 64, (e, k) => (e ? rej(e) : res(k))));
    const legacy = `${salt}:${key.toString("hex")}`;
    expect(await verifyPassword("old password here", legacy)).toBe(true);
    expect(await verifyPassword("old password hare", legacy)).toBe(false);
    expect(needsRehash(legacy)).toBe(true);
  });
  it("refuses a malformed or absurd parameter set rather than running it", async () => {
    expect(await verifyPassword("x", "scrypt$40$8$3$aa$bb")).toBe(false);
    expect(await verifyPassword("x", "garbage")).toBe(false);
  });
});
