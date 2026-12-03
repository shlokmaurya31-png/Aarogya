/**
 * Command centre (local tooling): screenshots of console screens in light and dark, at desktop (1440) and phone
 * (390) width, signed in as the synthetic owner from devConsoleOwner.ts. Usage:
 *   npx tsx scripts/lib/consoleShots.ts <base-url> <owner.json> <out-dir> <path>[,<path>…] [--palette]
 */
import { createHmac } from "node:crypto";
import { readFileSync, mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

function base32(s: string): Buffer {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, v = 0; const out: number[] = [];
  for (const ch of s.toUpperCase().replace(/[^A-Z2-7]/g, "")) { v = (v << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
function totp(secret: string, at = Date.now()): string {
  const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac("sha1", base32(secret)).update(c).digest(); const o = h[h.length - 1] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0");
}

async function main() {
  const [base, ownerFile, out, paths, ...flags] = process.argv.slice(2);
  const owner = JSON.parse(readFileSync(ownerFile, "utf8")) as { email: string; password: string; secret: string };
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto("/console/login");
  await page.getByLabel("Email").fill(owner.email);
  await page.getByLabel("Password").fill(owner.password);
  await page.getByRole("button", { name: "Continue" }).click();
  // A fresh step (the enrolment used the current one).
  await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 300));
  await page.getByLabel("Code from your authenticator app").fill(totp(owner.secret));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.pathname === "/console", { timeout: 60_000 });
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate((t) => localStorage.setItem("aarogya-theme", JSON.stringify({ state: { theme: t }, version: 0 })), theme);
    for (const [w, h, tag] of [[1440, 900, "desktop"], [390, 844, "phone"]] as const) {
      await page.setViewportSize({ width: w, height: h });
      for (const p of paths.split(",")) {
        const t0 = Date.now();
        await page.goto(p, { waitUntil: "load" });
        await page.locator("main h1").first().waitFor();
        await page.waitForTimeout(600); // charts settle (no animation)
        const ms = Date.now() - t0;
        const name = `${(p.replace(/^\/console\/?/, "") || "home").replace(/[/?=&]/g, "_")}-${theme}-${tag}.png`;
        await page.screenshot({ path: `${out}/${name}`, fullPage: true });
        const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        const culprits = sideways > 0 ? await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).slice(0, 60)} r=${Math.round(e.getBoundingClientRect().right)}`).slice(-4)) : [];
        console.log(`${name} ${ms} ms${sideways > 0 ? ` SIDEWAYS ${sideways}px ${culprits.join(" | ")}` : ""}`);
      }
      if (flags.includes("--palette")) {
        await page.goto("/console", { waitUntil: "load" }); await page.locator("main h1").first().waitFor();
        await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
        await page.keyboard.type("hosp");
        await page.waitForTimeout(600);
        await page.screenshot({ path: `${out}/palette-${theme}-${tag}.png` });
        console.log(`palette-${theme}-${tag}.png`);
        await page.keyboard.press("Escape");
      }
    }
  }
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
