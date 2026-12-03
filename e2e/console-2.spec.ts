import { createHmac } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { fixture } from "./fixture";
import { hospitalStep } from "./steps";

/**
 * Console 2 (docs/PLATFORM_CONSOLE_DESIGN.md §15) in the browser, on the console's own host. Each new screen passes
 * WCAG 2.2 AA (axe).
 *
 *   1. drill-down: an overview tile to the hospitals list to a hospital's page
 *   2. a pipeline lead moved to pilot
 *   3. a suppressed "<5" breakdown
 *   4. a CSV export (a reason asked for; the file is suppressed)
 *   5. an announcement to every hospital needs a second approver
 *   6. a launch checklist item updated
 *   7. a viewer sees every new screen and can change nothing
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
async function signIn(browser: Browser, who: { email: string; secret: string }) {
  const context = await browser.newContext({ baseURL: CONSOLE(), acceptDownloads: true });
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
let rare = "";
test.beforeAll(() => { rare = hospitalStep<{ rare: string }>("console-metrics").rare; });
// The console accounts are shared with platform-console.spec.ts, and each authenticator step is accepted once: let the
// step this file last used run out, so the next file's first code is a fresh one (not refused as a replay).
test.afterAll(async () => { await new Promise((r) => setTimeout(r, 30_000 - (Date.now() % 30_000) + 500)); });

test("console 2: drill-down from an overview tile to a hospital's page", async ({ browser }) => {
  test.setTimeout(180_000);
  const { context, page } = await signIn(browser, fixture().console.owner);
  await page.getByTestId("kpi-organisations").getByRole("link", { name: "Organisations" }).click();
  await page.waitForURL((u) => u.pathname === "/console/hospitals");
  const first = page.getByRole("table", { name: "Organisations" }).getByRole("link").first();
  const name = (await first.innerText()).trim();
  await first.click();
  await page.waitForURL((u) => /^\/console\/hospitals\/[^/]+$/.test(u.pathname));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.getByTestId("mfa-progress")).toBeVisible();
  await axe(page, "hospital page");
  await context.close();
});

test("console 2: a pipeline lead is moved to pilot", async ({ browser }) => {
  test.setTimeout(180_000);
  const { context, page } = await signIn(browser, fixture().console.owner);
  const lead = `Journey Hospital ${fixture().tag}`;
  await page.goto("/console/pipeline");
  const create = page.getByRole("form", { name: "Add lead" });
  await create.getByLabel("Hospital").fill(lead);
  await create.getByRole("button", { name: "Add lead" }).click();
  const card = page.getByTestId(`lead-${lead}`);
  await expect(card).toBeVisible();
  await card.getByLabel("Stage").selectOption("PILOT_AGREED");
  await card.getByLabel("Note on the change", { exact: false }).fill("Pilot agreed in the journey");
  await card.getByRole("button", { name: "Update" }).click();
  await expect(page.getByRole("region", { name: "PILOT_AGREED" }).getByTestId(`lead-${lead}`)).toBeVisible();
  await axe(page, "/console/pipeline");
  await context.close();
});

test("console 2: a small group shows as <5", async ({ browser }) => {
  test.setTimeout(120_000);
  const { context, page } = await signIn(browser, fixture().console.viewer);
  await page.goto("/console/growth?range=today");
  const row = page.getByTestId("breakdown-app-language").getByRole("row", { name: new RegExp(rare) });
  await expect(row.locator('[data-suppressed="true"]')).toHaveText("<5");
  await axe(page, "/console/growth");
  await context.close();
});

test("console 2: a CSV export asks for a reason, and the file is suppressed", async ({ browser }) => {
  test.setTimeout(120_000);
  const { context, page } = await signIn(browser, fixture().console.viewer);
  await page.goto("/console/growth?range=today");
  await page.getByRole("button", { name: "Export CSV" }).click();
  await page.getByLabel("Reason for the export").fill("Journey: weekly growth review");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download CSV" }).click();
  const file = await (await download).path();
  const { readFileSync } = await import("node:fs");
  const csv = readFileSync(file!, "utf8");
  expect(csv.split("\n")[0]).toBe("section,key,value,sum");
  expect(csv).toContain(`language,${rare},<5`);
  await context.close();
});

test("console 2: an announcement to every hospital waits for a second approver", async ({ browser }) => {
  test.setTimeout(240_000);
  const f = fixture();
  const owner = await signIn(browser, f.console.owner);
  const title = `Journey announcement ${f.tag}`;
  await owner.page.goto("/console/comms");
  const draft = owner.page.getByRole("form", { name: "Save draft" });
  await draft.getByLabel("Title").fill(title);
  await draft.getByLabel("Message").fill("A planned maintenance window on Sunday at 02:00 IST.");
  await draft.getByRole("button", { name: "Save draft" }).click();
  const card = owner.page.getByRole("region", { name: new RegExp(title) });
  await expect(card).toContainText("Preview");
  const req = card.getByRole("form", { name: "Request sending to every hospital" });
  await req.getByLabel("Reason").fill("Journey: tell every hospital");
  await req.getByLabel("Authenticator code").fill(await freshCode(f.console.owner.secret));
  await req.getByRole("button", { name: "Request sending to every hospital" }).click();
  await expect(req.getByRole("status")).toContainText("waits for a second owner or admin");
  const admin = await signIn(browser, f.console.admin);
  await admin.page.goto("/console/approvals");
  const pending = admin.page.getByRole("row", { name: /ANNOUNCE_ALL/ }).first();
  await pending.getByLabel("Authenticator code").fill(await freshCode(f.console.admin.secret));
  await pending.getByRole("button", { name: "Approve" }).click();
  await expect(admin.page.getByRole("row", { name: /ANNOUNCE_ALL/ })).toHaveCount(0);
  await owner.page.goto("/console/comms");
  await expect(owner.page.getByRole("region", { name: new RegExp(`${title} · sent`) })).toBeVisible();
  await owner.context.close(); await admin.context.close();
});

test("console 2: a launch checklist item is updated", async ({ browser }) => {
  test.setTimeout(180_000);
  const { context, page } = await signIn(browser, fixture().console.owner);
  await page.goto("/console/launch");
  await page.getByRole("button", { name: "Add missing items from the docs" }).click();
  const item = page.getByTestId("launch-status-item-1");
  await expect(item).toBeVisible();
  const row = page.getByRole("row").filter({ has: item });
  await row.getByLabel("Status").selectOption("IN_PROGRESS");
  await row.getByLabel("Owner").fill("Engineering lead");
  await row.getByRole("button", { name: "Update" }).click();
  await expect(page.getByTestId("launch-status-item-1")).toHaveText("in progress");
  await axe(page, "/console/launch");
  await context.close();
});

test("console 2: a viewer sees every new screen and can change nothing", async ({ browser }) => {
  test.setTimeout(240_000);
  const { context, page } = await signIn(browser, fixture().console.viewer);
  for (const path of ["/console", "/console/pipeline", "/console/growth", "/console/network", "/console/records", "/console/ai", "/console/launch", "/console/infra", "/console/support", "/console/comms", "/console/team", "/console/flags"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // No action form: the range bar is a search region (a read), and CSV export is a button until used (also a read).
    await expect(page.locator("main form[aria-label]")).toHaveCount(0);
    await axe(page, path);
  }
  for (const op of [{ op: "lead.create", name: "x" }, { op: "launch.sync" }, { op: "announcement.draft", title: "x", body: "y" }, { op: "flag.define", key: "a.b", description: "x" }, { op: "cost.enter" }]) {
    const status = await page.evaluate(async (b) => (await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) })).status, op);
    expect(status, op.op).toBe(403);
  }
  await context.close();
});
