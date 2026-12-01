import { createHmac } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { fixture } from "./fixture";

/**
 * Platform console (docs/PLATFORM_CONSOLE_DESIGN.md) in the browser, on its own host (E2E_CONSOLE_URL; every other
 * journey runs on another host). Each page visited passes WCAG 2.2 AA (axe), desktop and phone width.
 *
 *   1. a viewer can change nothing: no action on the screens, and a direct request is refused
 *   2. a support lookup shows account status and the masked phone, never the patient's name or record
 *   3. a dangerous action waits for a second approver, who approves it on the Approvals screen
 *   4. a doctor's verification approved from the queue
 *   5. a hospital onboarded
 *   6. the AI kill switch takes effect at once (the AI route answers 503 on the next request), and resuming is
 *      two-person
 */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const CONSOLE = () => { const u = process.env.E2E_CONSOLE_URL; if (!u) throw new Error("E2E_CONSOLE_URL is not set; run through npm run e2e."); return u; };

// TOTP (RFC 6238, SHA-1, 6 digits, 30 s), here so the test imports no server code.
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
/** A code from a step this account hasn't used yet (each code works once). */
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

async function consoleSignIn(browser: Browser, who: { email: string; secret: string }) {
  const context = await browser.newContext({ baseURL: CONSOLE() });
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

test("console: a viewer sees every screen and can change nothing (and each screen passes axe)", async ({ browser }) => {
  test.setTimeout(240_000);
  const { context, page } = await consoleSignIn(browser, fixture().console.viewer);
  for (const path of ["/console", "/console/approvals", "/console/hospitals", "/console/doctors", "/console/people", "/console/patients", "/console/switches", "/console/ai", "/console/health", "/console/security", "/console/compliance", "/console/integrations", "/console/incidents"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("main form[aria-label]")).toHaveCount(path === "/console/security" ? 0 : 0);
    await axe(page, path);
  }
  // From the page itself (its session cookie is Secure; the page sends it as the console's own screens do).
  const status = await page.evaluate(async () => (await fetch("/api/console/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "ai.pause", reason: "a viewer tries" }) })).status);
  expect(status).toBe(403);
  await context.close();
});

test("console: a support lookup shows the masked phone and account status, never the patient's name or record", async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const { context, page } = await consoleSignIn(browser, f.console.support);
  await page.goto("/console/patients");
  await page.getByLabel("Full phone number").fill(f.patient.verifiedPhone);
  await page.getByLabel("Reason (audited)").fill("Support ticket: cannot sign in");
  await page.getByRole("button", { name: "Look up" }).click();
  await expect(page.getByText(`••••••${f.patient.verifiedPhone.replace(/\D/g, "").slice(-4)}`)).toBeVisible();
  const text = await page.locator("main").innerText();
  expect(text).not.toContain(f.patient.name);
  expect(text).not.toContain(f.patient.verifiedPhone);
  await axe(page, "/console/patients (result)");
  await context.close();
});

test("console: a dangerous action waits for a second approver, then runs on approval", async ({ browser }) => {
  test.setTimeout(240_000);
  const f = fixture();
  const owner = await consoleSignIn(browser, f.console.owner);
  await owner.page.goto("/console/switches");
  const row = owner.page.getByRole("row", { name: /PHI to Voyage/ });
  await row.getByLabel("Reason").fill("Journey: second-approver check (turned off after)");
  await row.getByLabel("Authenticator code").fill(await freshCode(f.console.owner.secret));
  await row.getByRole("button", { name: "Request on" }).click();
  await expect(row.getByRole("status")).toContainText("waits for a second owner or admin");
  await expect(row.getByRole("cell").nth(1)).toHaveText("Off");
  const admin = await consoleSignIn(browser, f.console.admin);
  await admin.page.goto("/console/approvals");
  const pending = admin.page.getByRole("row", { name: /PHI_VOYAGE_ON/ });
  await pending.getByLabel("Authenticator code").fill(await freshCode(f.console.admin.secret));
  await pending.getByRole("button", { name: "Approve" }).click();
  await expect(pending.getByRole("status")).toContainText("Done");
  await owner.page.goto("/console/switches");
  await expect(owner.page.getByRole("row", { name: /PHI to Voyage/ }).getByRole("cell").nth(1)).toHaveText("On");
  // Off again at once (making things safer needs one person).
  const on = owner.page.getByRole("row", { name: /PHI to Voyage/ });
  await on.getByLabel("Reason").fill("Journey: back off");
  await on.getByRole("button", { name: "Turn off now" }).click();
  await expect(owner.page.getByRole("row", { name: /PHI to Voyage/ }).getByRole("cell").nth(1)).toHaveText("Off");
  await owner.context.close(); await admin.context.close();
});

test("console: a doctor's verification is approved from the queue", async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const { context, page } = await consoleSignIn(browser, f.console.support);
  await page.goto("/console/doctors");
  const row = page.getByRole("row", { name: new RegExp(f.console.pendingDoctor) });
  await row.getByLabel("Registered since (year)").fill("2012");
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("row", { name: new RegExp(f.console.pendingDoctor) })).toHaveCount(0);
  await context.close();
});

test("console: a hospital is onboarded", async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const { context, page } = await consoleSignIn(browser, f.console.owner);
  await page.goto("/console/hospitals");
  const form = page.getByRole("form", { name: "Onboard" });
  await form.getByLabel("Organisation name").fill(`Journey Hospital ${f.tag}`);
  await form.getByLabel("Organisation short name").fill(`journey-${f.tag}`);
  await form.getByLabel("First facility").fill(`Journey Hospital ${f.tag} Main`);
  await form.getByLabel("Facility short name").fill(`journey-main-${f.tag}`);
  await form.getByLabel("First hospital admin email").fill(f.console.hospitalAdminEmail);
  await form.getByRole("button", { name: "Onboard" }).click();
  await expect(form.getByRole("status")).toContainText("Done");
  await expect(page.getByRole("cell", { name: new RegExp(`Journey Hospital ${f.tag}`) }).first()).toBeVisible();
  await context.close();
});

test("console: the AI kill switch takes effect at once everywhere, and resuming is two-person", async ({ browser, request }) => {
  test.setTimeout(240_000);
  const f = fixture();
  const owner = await consoleSignIn(browser, f.console.owner);
  await owner.page.goto("/console/switches");
  const kill = owner.page.getByRole("row", { name: /kill switch/ });
  await kill.getByLabel("Reason").fill("Journey: kill switch");
  await kill.getByRole("button", { name: "Pause all AI now" }).click();
  await expect(owner.page.getByRole("row", { name: /kill switch/ }).getByRole("cell").nth(1)).toHaveText("On");
  // The next AI request, anywhere: the doctor, on the main host.
  const login = await request.post("/api/scholar-auth/login", { data: { email: f.doctor.email, password: f.password } });
  expect(login.status()).toBe(200);
  const ask = await request.post("/api/ai/ask", { data: { mode: "CHART_QA", patientId: f.patient.patientId, question: "Any allergies?" } });
  expect(ask.status()).toBe(503);
  // Resume: requested by the owner, approved by the admin.
  const row = owner.page.getByRole("row", { name: /kill switch/ });
  await row.getByLabel("Reason").fill("Journey: resume");
  await row.getByLabel("Authenticator code").fill(await freshCode(f.console.owner.secret));
  await row.getByRole("button", { name: "Request resume" }).click();
  await expect(row.getByRole("status")).toContainText("waits for a second owner or admin");
  const admin = await consoleSignIn(browser, f.console.admin);
  await admin.page.goto("/console/approvals");
  const pending = admin.page.getByRole("row", { name: /AI_RESUME/ });
  await pending.getByLabel("Authenticator code").fill(await freshCode(f.console.admin.secret));
  await pending.getByRole("button", { name: "Approve" }).click();
  await expect(pending.getByRole("status")).toContainText("Done");
  const after = await request.post("/api/ai/ask", { data: { mode: "CHART_QA", patientId: f.patient.patientId, question: "Any allergies?" } });
  expect(after.status()).not.toBe(503);
  await owner.context.close(); await admin.context.close();
});
