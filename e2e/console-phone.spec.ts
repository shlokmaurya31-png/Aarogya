import { createHmac } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { fixture } from "./fixture";

/**
 * Console 3 (docs/PLATFORM_CONSOLE_DESIGN.md §12, §15): every console screen at phone width (390 × 844), as an owner
 * (who sees every action): no horizontal scroll of the page, every action reachable (scrolled into view, it sits
 * within the screen's width), and axe clean (WCAG 2.2 AA).
 */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const CONSOLE = () => { const u = process.env.E2E_CONSOLE_URL; if (!u) throw new Error("E2E_CONSOLE_URL is not set; run through npm run e2e."); return u; };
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
const SCREENS = ["/console", "/console/pipeline", "/console/hospitals", "/console/growth", "/console/network", "/console/doctors", "/console/records", "/console/ai", "/console/launch", "/console/infra",
  "/console/support", "/console/comms", "/console/team", "/console/flags", "/console/approvals", "/console/people", "/console/patients", "/console/switches", "/console/health", "/console/security",
  "/console/compliance", "/console/integrations", "/console/incidents"];

test("console 3: every console screen works at phone width (no sideways scroll, every action reachable, axe clean)", async ({ browser }) => {
  test.setTimeout(420_000);
  const who = fixture().console3.owner;
  // A phone-sized screen; still Chromium (the console is used from a browser, not the native app).
  const context = await browser.newContext({ baseURL: CONSOLE(), viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto("/console/login");
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(fixture().password);
  const login = page.waitForResponse((r) => r.url().endsWith("/api/scholar-auth/login"));
  await page.getByRole("button", { name: "Continue" }).click();
  const lr = await login;
  expect(`${lr.status()} ${(await lr.text()).slice(0, 200)}`).toMatch(/^200 .*mfaRequired/);
  await page.getByLabel("Code from your authenticator app").fill(totp(who.secret));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.pathname === "/console");
  const org = await page.evaluate(async () => (await (await fetch("/api/console/search?q=Aarogya")).json()).results.find((r: { kind: string; href: string }) => r.kind === "hospital")?.href as string | undefined);
  const problems: string[] = [];
  for (const path of [...SCREENS, ...(org ? [org] : [])]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) {
      // Name the element that sticks out (the deepest one past the screen's edge), so a failure says where to look.
      const culprit = await page.evaluate(() => {
        const w = document.documentElement.clientWidth;
        const clipped = (e: Element) => { for (let p = e.parentElement; p; p = p.parentElement) if (/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowX)) return true; return false; };
        const out = [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > w + 1 && !clipped(e) && ![...e.children].some((c) => c.getBoundingClientRect().right > w + 1));
        const e = out[0];
        return e ? `<${e.tagName.toLowerCase()} class="${(e.getAttribute("class") ?? "").slice(0, 60)}"> "${(e.textContent ?? "").trim().slice(0, 40)}" right ${Math.round(e.getBoundingClientRect().right)}` : "none found in main";
      });
      problems.push(`${path}: the page scrolls sideways by ${overflow}px (${culprit})`);
    }
    const buttons = page.locator("main button:visible, main a[href]:visible");
    for (let i = 0; i < (await buttons.count()); i++) {
      const b = buttons.nth(i);
      await b.scrollIntoViewIfNeeded();
      const box = await b.boundingBox();
      if (!box || box.x < -1 || box.x + box.width > 391) problems.push(`${path}: "${((await b.innerText()) || "").slice(0, 30)}" is out of reach (${box ? `x ${Math.round(box.x)}, w ${Math.round(box.width)}` : "no box"})`);
    }
    const r = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
    for (const v of r.violations) problems.push(`${path}: axe ${v.id} (${v.nodes.length})`);
  }
  expect(problems).toEqual([]);
  await context.close();
});
