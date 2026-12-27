import { createHmac } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { fixture } from "./fixture";
import { hospitalStep } from "./steps";

/**
 * Command centre (docs/PLATFORM_CONSOLE_DESIGN.md §21) in the browser, on the console's own host. Every new screen
 * passes WCAG 2.2 AA (axe).
 *
 *   1. the owner customises the home dashboard (add a tile, resize it, save; it survives a reload)
 *   2. the command palette (Ctrl/Cmd-K) jumps to a hospital
 *   3. drill-down from a hospital-operations tile to the hospital's operations
 *   4. a weekly report is generated, downloaded (PDF and CSV) and found in the archive
 *   5. a scheduled report's link needs sign-in
 *   6. the event explorer shows a dead-letter event and retries it
 *   7. a viewer can see the new screens but change nothing
 *   8. single owner: a passkey (virtual authenticator), a code, the 1-hour wait, then cancel
 *   9. every new screen at phone width: no sideways scroll, axe clean
 */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const CONSOLE = () => { const u = process.env.E2E_CONSOLE_URL; if (!u) throw new Error("E2E_CONSOLE_URL is not set; run through npm run e2e."); return u; };
const NEW_SCREENS = ["/console", "/console/notifications", "/console/operations", "/console/patient-platform", "/console/spine", "/console/internals", "/console/engineering", "/console/business", "/console/security", "/console/compliance", "/console/reports", "/console/settings/keys"];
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
const used = new Map<string, number>();
async function freshCode(secret: string): Promise<string> {
  for (;;) {
    const step = Math.floor(Date.now() / 30_000);
    if ((used.get(secret) ?? -1) < step) { used.set(secret, step); return totp(secret); }
    await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 250));
  }
}
async function axe(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
  expect(r.violations.map((v) => `${where}: ${v.id} (${v.nodes.length})`)).toEqual([]);
}
// Sign-in allows 30 per client address per 15 minutes: this spec's contexts use addresses of their own, so its sign-ins
// never spend the other journeys' allowance (as staff-ai.spec.ts does).
let client = 0;
const ownAddress = () => ({ "x-forwarded-for": `10.231.${Math.floor(Math.random() * 200)}.${++client}` });
async function signIn(browser: Browser, who: { email: string; secret: string }, baseURL = CONSOLE()): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL, acceptDownloads: true, extraHTTPHeaders: ownAddress() });
  const page = await context.newPage();
  await page.goto("/console/login");
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(fixture().password);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Code from your authenticator app").fill(await freshCode(who.secret));
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.pathname === "/console");
  return { context, page };
}

test.describe.configure({ mode: "serial" });
let owner: { context: BrowserContext; page: Page };
let hospital: { organizationId: string; name: string };
test.beforeAll(async ({ browser }) => {
  hospital = hospitalStep<{ organizationId: string; name: string }>("cc-rollup");
  owner = await signIn(browser, fixture().commandCentre.owner);
});
test.afterAll(async () => { await owner?.context.close(); });

test("1. the owner customises the home dashboard", async () => {
  const { page } = owner;
  await page.goto("/console");
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
  await page.getByTestId("customise").click();
  await page.getByTestId("tile-add-select").selectOption({ label: "OPD visits" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "Size L for OPD visits" }).click();
  await page.getByRole("button", { name: "Move OPD visits earlier" }).click();
  await page.getByTestId("layout-save").click();
  await expect(page.getByRole("status").filter({ hasText: "Layout saved." })).toBeVisible();
  await page.reload();
  const tile = page.locator('[data-tile="ops.opdVisits"]');
  await expect(tile).toBeVisible();
  await expect(tile).toHaveClass(/lg:col-span-6/);
  await axe(page, "home");
});

test("2. the command palette jumps to a hospital", async () => {
  const { page } = owner;
  await page.goto("/console");
  await page.locator("[data-console][data-ready]").waitFor(); // the shortcut listener is attached once the shell is mounted
  await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  const palette = page.getByTestId("command-palette");
  await expect(palette).toBeVisible();
  await page.getByRole("combobox", { name: /Jump to a screen/ }).fill(hospital.name.slice(0, 12));
  const option = palette.getByRole("option").filter({ hasText: hospital.name }).filter({ hasText: "hospital" }).first();
  await expect(option).toBeVisible();
  await axe(page, "command palette");
  await option.click();
  await page.waitForURL((u) => u.pathname === `/console/hospitals/${hospital.organizationId}`);
});

test("3. drill-down from a hospital-operations tile to its detail", async () => {
  const { page } = owner;
  await page.goto("/console");
  await page.locator('[data-tile="ops.opdVisits"]').getByRole("link").click();
  await page.waitForURL((u) => u.pathname === "/console/operations");
  await axe(page, "operations");
  await page.getByTestId("ops-table").getByRole("link", { name: hospital.name }).click();
  await page.waitForURL((u) => u.pathname === `/console/operations/${hospital.organizationId}`);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(hospital.name);
  await expect(page.getByTestId("ops-facility-table")).toBeVisible();
  await axe(page, "hospital operations");
});

test("4. a weekly report is generated, downloaded and found in the archive", async () => {
  const { page } = owner;
  await page.goto("/console/reports");
  await page.getByTestId("report-template").selectOption("WEEKLY_BUSINESS");
  await page.getByTestId("report-generate").click();
  await page.waitForURL(/\/console\/reports\/[a-z0-9]+$/);
  const id = new URL(page.url()).pathname.split("/").pop()!;
  await expect(page.getByTestId("report").getByRole("heading", { level: 1, name: "Weekly business report" })).toBeVisible();
  await axe(page, "report");
  const [pdf] = await Promise.all([page.waitForEvent("download"), page.getByTestId("report-pdf").click()]);
  expect(pdf.suggestedFilename()).toMatch(/^weekly_business-v\d+\.pdf$/);
  const [csv] = await Promise.all([page.waitForEvent("download"), page.getByTestId("report-csv").click()]);
  expect(csv.suggestedFilename()).toMatch(/\.csv$/);
  await page.goto("/console/reports");
  await expect(page.getByTestId("report-archive").getByRole("link").filter({ hasText: "Weekly business report" }).first()).toBeVisible();
  await expect(page.locator(`a[href="/console/reports/${id}"]`).first()).toBeVisible();
  await axe(page, "reports");
});

test("5. a scheduled report's link needs sign-in", async ({ browser }) => {
  const { page } = owner;
  await page.goto("/console/reports");
  const form = page.getByRole("form", { name: "Schedule a report" });
  await form.getByLabel("Template").selectOption("WEEKLY_BUSINESS");
  await form.getByRole("button", { name: "Schedule" }).click();
  await expect(form.getByRole("status")).toContainText("Scheduled");
  const { reportId } = hospitalStep<{ reportId: string }>("cc-schedule-due");
  // The email's link, opened without a console session: the sign-in page, never the report.
  const anon = await browser.newContext({ baseURL: CONSOLE(), extraHTTPHeaders: ownAddress() });
  const p2 = await anon.newPage();
  await p2.goto(`/console/reports/${reportId}`);
  await expect(p2).toHaveURL(/\/console\/login/);
  await expect(p2.getByTestId("report")).toHaveCount(0);
  await anon.close();
  await page.goto(`/console/reports/${reportId}`);
  await expect(page.getByTestId("report")).toContainText("scheduled");
});

test("6. the event explorer shows a dead-letter event and retries it", async () => {
  const { page } = owner;
  const { eventId, aggregateId } = hospitalStep<{ eventId: string; aggregateId: string }>("cc-dead-letter");
  await page.goto("/console/spine");
  const row = page.getByTestId("dead-letter-row").filter({ hasText: eventId });
  await expect(row).toBeVisible();
  await axe(page, "event explorer");
  await row.getByLabel("Reason (the fix)").fill("E2E: the consumer was fixed");
  await row.getByRole("button", { name: "Retry" }).click();
  // The page refreshes itself and the row leaves the dead letters; the confirmation outlives the row, until dismissed.
  await expect(row).toHaveCount(0);
  const confirmation = page.getByTestId("console-confirmation");
  await expect(confirmation.getByRole("status")).toHaveText("Retry: Done.");
  await axe(page, "event explorer, confirmation");
  await confirmation.getByRole("button", { name: "Dismiss" }).click();
  await expect(confirmation).toHaveCount(0);
  // The event itself, read again from the server: back in the queue (RETRY) or already on its way through the worker.
  await page.goto(`/console/spine?aggregateId=${aggregateId}`);
  await expect(page.getByTestId("dead-letter-row").filter({ hasText: eventId })).toHaveCount(0);
  const event = page.getByTestId("event-list").getByRole("row").filter({ hasText: "PlatformActionRecorded" });
  await expect(event).toHaveCount(1);
  await expect(event.getByRole("cell").nth(1)).toHaveText(/^(RETRY|PROCESSING|PROCESSED)$/);
});

test("7. a viewer can see the new screens but change nothing", async ({ browser }) => {
  const { context, page } = await signIn(browser, fixture().commandCentre.viewer);
  for (const p of NEW_SCREENS) {
    await page.goto(p);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  }
  await page.goto("/console/reports");
  await expect(page.getByTestId("report-generate")).toHaveCount(0);
  await expect(page.getByRole("form", { name: "Schedule a report" })).toHaveCount(0);
  await page.goto("/console/spine");
  await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await page.goto("/console/settings/keys");
  await expect(page.getByRole("form", { name: "Add a passkey or security key" })).toHaveCount(0);
  const statuses = await page.evaluate(async () => Promise.all([
    { op: "report.generate", template: "WEEKLY_BUSINESS", query: "range=7d" }, { op: "report.schedule.create", template: "SECURITY", cadence: "WEEKLY" },
    { op: "spine.retry", eventId: "x", reason: "viewer tries" }, { op: "passkey.options", code: "000000" }, { op: "dangerous.request", kind: "REAL_DATA_ON", reason: "viewer tries this", code: "000000" },
  ].map((b) => fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).then((r) => r.status))));
  expect(statuses).toEqual([403, 403, 403, 403, 403]);
  await context.close();
});

test("8. single owner: passkey, code, the 1-hour wait, then cancel", async ({ browser }) => {
  test.setTimeout(240_000);
  const { setAside } = hospitalStep<{ setAside: string[] }>("cc-single-owner-on");
  const passkeyHost = CONSOLE().replace("127.0.0.1", "console.localhost");
  let ctx: BrowserContext | null = null;
  try {
    const { context, page } = await signIn(browser, fixture().commandCentre.owner, passkeyHost);
    ctx = context;
    const cdp = await context.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await page.goto("/console/settings/keys");
    await expect(page.getByTestId("control-mode")).toContainText("Single-owner mode");
    await axe(page, "security keys");
    const add = page.getByRole("form", { name: "Add a passkey or security key" });
    await add.getByLabel("Name").fill("E2E virtual key");
    await add.getByLabel("Authenticator code").fill(await freshCode(fixture().commandCentre.owner.secret));
    await add.getByRole("button", { name: "Add a key" }).click();
    await expect(add.getByRole("status")).toContainText("Added");
    await expect(page.getByTestId("passkey-list")).toContainText("E2E virtual key");
    // A guarded action: the browser signs with the passkey, the code goes with it, and it waits an hour.
    await page.goto("/console/switches");
    const req = page.getByRole("form", { name: "Request on" }).first();
    await req.getByLabel("Reason").fill("E2E: single-owner passkey journey");
    await req.getByLabel("Authenticator code").fill(await freshCode(fixture().commandCentre.owner.secret));
    await req.getByRole("button", { name: "Request on" }).click();
    await expect(req.getByRole("status")).toContainText("Requested with your passkey");
    await expect(req.getByRole("status")).toContainText("in 1 hour");
    await page.goto("/console/approvals");
    const row = page.getByRole("row").filter({ hasText: "single owner · passkey" }).first();
    await expect(row).toBeVisible();
    await expect(row.getByTestId("runs-in")).toContainText(/in (59|60) min|in 1 h 0 min/);
    await axe(page, "approvals");
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("row").filter({ hasText: "single owner · passkey" })).toHaveCount(0);
  } finally {
    await ctx?.close();
    hospitalStep("cc-single-owner-off", JSON.stringify(setAside));
  }
});

test("9. every new screen at phone width: no sideways scroll, axe clean", async () => {
  const { page } = owner;
  await page.setViewportSize({ width: 390, height: 844 });
  const wide: string[] = [];
  for (const p of NEW_SCREENS) {
    await page.goto(p);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (over > 0) wide.push(`${p} +${over}px`);
    await axe(page, `${p} (phone)`);
  }
  expect(wide).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 800 });
});
