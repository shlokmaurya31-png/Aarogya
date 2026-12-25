import { expect, test } from "@playwright/test";
import { fixture, totp } from "./fixture";
import { hospitalStep } from "./steps";

/**
 * A console member with no authenticator yet, on the console's own host: the password leads to the console's set-up page
 * (it gives no session), the setup key then a code turn the app on, the recovery codes are shown to save, and only then
 * does the console open.
 */
const CONSOLE = () => { const u = process.env.E2E_CONSOLE_URL; if (!u) throw new Error("E2E_CONSOLE_URL is not set; run through npm run e2e."); return u; };

test("console: a member with no authenticator sets one up on the console and is shown the recovery codes", async ({ browser }) => {
  const who = hospitalStep<{ email: string }>("console-no-mfa");
  const context = await browser.newContext({ baseURL: CONSOLE(), extraHTTPHeaders: { "x-forwarded-for": `10.47.${Math.floor(Math.random() * 200)}.9` } });
  const page = await context.newPage();
  await page.goto("/console/login");
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(fixture().password);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL((u) => u.pathname === "/console/enrol");
  // The page follows its language picker; Hindi here, then back to English for the rest.
  await page.getByTestId("authenticator-language").selectOption("hi");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("अपना ऑथेंटिकेटर ऐप सेट करें");
  await expect(page.getByRole("button", { name: "मेरी सेटअप कुंजी दिखाएँ" })).toBeVisible();
  await page.getByTestId("authenticator-language").selectOption("en");
  const begun = page.waitForResponse((r) => r.url().endsWith("/api/scholar-auth/enrol"));
  await page.getByRole("button", { name: "Show my setup key" }).click();
  expect((await begun).status()).toBe(200);
  const secret = (await page.locator("form p.font-mono").innerText()).replace(/\s/g, "");
  await page.locator("form input").first().fill("12");
  await page.locator('form button[type="submit"]').click();
  await expect(page.locator("form").getByRole("alert")).toHaveText("That code didn't work. Enter the current code from the app.");
  await page.locator("form input").first().fill(totp(secret));
  await page.locator('form button[type="submit"]').click();
  await expect(page.getByTestId("recovery-codes").getByRole("listitem")).toHaveCount(10);
  await page.getByRole("button", { name: "I've saved them" }).click();
  await page.waitForURL((u) => u.pathname === "/console");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await context.close();
});
