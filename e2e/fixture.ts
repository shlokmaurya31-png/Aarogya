import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Dialog, Page, Response } from "@playwright/test";
import type { E2eFixture } from "../scripts/lib/e2eFixture";

export function fixture(): E2eFixture {
  const file = process.env.E2E_FIXTURE;
  if (!file) throw new Error("E2E_FIXTURE is not set; run the smoke tests through `npm run e2e:smoke`.");
  return JSON.parse(readFileSync(file, "utf8")) as E2eFixture;
}

/** Signs in on a login form (the patient portal's or the main one): email and password fields, then submit. */
export async function signIn(page: Page, url: string, email: string, password: string) {
  await page.goto(url);
  await page.locator('input[type="email"]').first().fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  const secret = fixture().mfa?.[email];
  if (!secret) {
    await page.locator('form button[type="submit"]').first().click();
    return;
  }
  // Security wave 1: administrators have an authenticator; the sign-in form asks for its code in a prompt. Answer it
  // (waiting for the next 30-second step if this account's current code was just used), then stop listening so the
  // journey's own dialogs behave as before.
  // The server refuses a code from a 30-second step this account already used (replay protection), and the suite signs
  // the same administrator in several times a minute, so never answer with a step this process has used for the secret.
  const onDialog = async (d: Dialog) => {
    if (!/authenticator/i.test(d.message())) return;
    if (/didn't work/i.test(d.message()) || Math.floor(Date.now() / 30_000) <= (usedStep.get(secret) ?? -1))
      await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 300));
    const at = Date.now();
    usedStep.set(secret, Math.floor(at / 30_000));
    await d.accept(totp(secret, at));
  };
  page.on("dialog", onDialog);
  const accepted = page.waitForResponse((r) => r.url().endsWith("/api/scholar-auth/mfa") && r.status() === 200, { timeout: 90_000 });
  await page.locator('form button[type="submit"]').first().click();
  await accepted;
  page.off("dialog", onDialog);
}

/** The last 30-second step answered per authenticator secret (one worker: playwright.config.ts). */
const usedStep = new Map<string, number>();

/** The current TOTP code for a base32 secret (RFC 6238, 30-second steps, 6 digits). */
export function totp(secret: string, at = Date.now()): string {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, v = 0; const out: number[] = [];
  for (const ch of secret.toUpperCase().replace(/[^A-Z2-7]/g, "")) { v = (v << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", Buffer.from(out)).update(c).digest(); const o = h[h.length - 1] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0");
}

/**
 * A response's body for an assertion's failure message, read only when it
 * failed. Signed-in responses are Cache-Control: no-store (Flagship 4, step 3),
 * and Chromium keeps no copy of such a body for the test once the page has
 * read it, so reading it unconditionally would hang a passing test.
 */
export async function bodyIfFailed(r: Response, passed: boolean): Promise<string> {
  return passed ? "" : r.text().catch(() => "(the response body is no longer available)");
}
