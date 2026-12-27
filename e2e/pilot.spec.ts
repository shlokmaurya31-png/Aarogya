import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { fixture, signIn } from "./fixture";
import { hospitalStep } from "./steps";
import { ActionCounter, reportActions } from "./actions";
import { settled } from "./settled";

/**
 * Clinic pilot — the doctor's whole pilot day on a phone (390 × 844, touch), counted against the action budgets:
 *   1. the demo clinic: "Demo" on every screen, its synthetic patients, nothing to order labs from;
 *   2. a real set-up, the first-run checklist, and the first walk-in and prescription (the checklist ticks, then goes);
 *   3. a repeat prescription within its budget (3 taps, no typing);
 *   4. a lab order from the visit; the lab releases a critical value; the doctor is alerted and, not opening it in 15
 *      minutes, it escalates to the clinic's other doctor, who has it on their phone;
 *   5. the patient receives everything: the prescription by WhatsApp and in the app, and the lab report notice;
 *   6. "Send feedback" with a masked picture previewed first, and the getting-started sheet in Hindi and English.
 */
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
test.use(PHONE);
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const WHATSAPP = path.join(process.cwd(), ".data", "outbox", "whatsapp.jsonl");

let client = 0;
const address = () => ({ "x-forwarded-for": `10.46.${Math.floor(Math.random() * 200)}.${++client}` });
test.beforeEach(async ({ context }) => { await context.setExtraHTTPHeaders(address()); });

async function phoneAs(browser: Browser, email: string, password: string, url: string) {
  const ctx = await browser.newContext({ ...PHONE, extraHTTPHeaders: address() });
  const page = await ctx.newPage();
  await signIn(page, "/login", email, password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.goto(url);
  return page;
}

async function startVisit(page: Page, name: string) {
  await page.goto("/clinic");
  const start = page.getByRole("button", { name: "Start visit" });
  await page.getByTestId("token-row").filter({ hasText: name }).filter({ has: start }).last().getByRole("button", { name: "Start visit" }).click();
  await page.waitForURL(/\/clinic\/visit\//);
  await expect(page.getByTestId("visit-patient")).toHaveText(name);
}

async function sign(page: Page) {
  const signed = page.waitForResponse((r) => r.request().method() === "POST" && /\/api\/clinic\/visits\/[^/]+\/prescription$/.test(new URL(r.url()).pathname));
  const popup = page.waitForEvent("popup");
  await page.getByTestId("sign-print").click();
  expect((await signed).status()).toBe(200);
  await (await popup).close();
  await expect(page.getByTestId("rx-signed")).toBeVisible();
}

test("pilot: the demo clinic on a phone says Demo on every screen and has its sample patients", async ({ page }) => {
  const demo = hospitalStep<{ email: string; password: string }>("demo-reset");
  await signIn(page, "/login", demo.email, demo.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  for (const p of ["/clinic", "/clinic/follow-ups", "/clinic/day", "/clinic/settings"]) {
    await page.goto(p);
    await expect(page.getByTestId("demo-banner")).toBeVisible();
    await expect(page.getByTestId("demo-banner")).toContainText("Demo");
  }
  await page.goto("/clinic");
  await expect(page.getByTestId("token-row").filter({ hasText: "Suresh Yadav" })).toHaveCount(1);
  // Its set-up is complete: no checklist.
  await expect(page.getByTestId("first-run-checklist")).toHaveCount(0);
  await settled(page);
  const axe = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
  // A demo visit lists no lab to order from.
  const labs = await page.request.get("/api/clinic/labs");
  expect(((await labs.json()) as { labs: unknown[] }).labs).toHaveLength(0);
  // ...and the visit says so, rather than showing an empty order form.
  await startVisit(page, "Suresh Yadav");
  await expect(page.getByTestId("lab-demo")).toHaveText("The demo clinic doesn't send orders to a lab.");
  await expect(page.getByTestId("lab-pick")).toHaveCount(0);
});

test("pilot: a doctor's first day on a phone: set-up, checklist, walk-in, repeat, a lab order, a critical result escalated, the patient told, feedback and the sheet", async ({ page, context, browser }) => {
  test.setTimeout(300_000);
  const f = fixture();
  const doctor = hospitalStep<{ email: string }>("pilot-doctor");
  const clinicName = `Gupta Clinic ${f.tag}`;
  const walkIn = `Pilot Walk-in ${f.tag}`;
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 28.5355, longitude: 77.21 });
  const acts = await ActionCounter.attach(page, ["medicineSearch"]);
  await signIn(page, "/login", doctor.email, f.password);

  // 1. Real set-up, counted to the first patient's token (12 typed fields, 6 screens).
  await page.waitForURL(/\/clinic\/setup/);
  acts.start("setup");
  await page.getByLabel("Clinic name").fill(clinicName);
  await page.getByLabel("Address").fill("8 Lajpat Nagar II, Central Market");
  await page.getByLabel("PIN code").fill("110024");
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByText("Location set")).toBeVisible();
  await page.getByRole("button", { name: "Set up clinic" }).click();
  await page.waitForURL((u) => u.pathname === "/clinic");

  // The checklist: timings and fee came with set-up; the phone, a patient and a prescription are still to do.
  const checklist = page.getByTestId("first-run-checklist");
  await expect(checklist).toBeVisible();
  await expect(page.getByTestId("check-timings")).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("check-fees")).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("check-profile")).toHaveAttribute("data-done", "false");
  await expect(page.getByTestId("check-firstPatient")).toHaveAttribute("data-done", "false");

  // 2. The first walk-in (4 typed fields) and their prescription.
  acts.start("walkin");
  await page.getByLabel("Search by phone, name or ID").fill(walkIn);
  await page.getByText("New patient", { exact: true }).click();
  await page.getByLabel("Age (years)").fill("47");
  await page.getByLabel("Mobile number").fill("9876505678");
  await page.locator("form").getByRole("button", { name: "Give token" }).click();
  await expect(page.getByText(/^Token [A-Z]-\d+ given$/)).toBeVisible();
  const walkInActs = acts.stop("walkin");
  const setupActs = acts.stop("setup");
  reportActions("pilot (phone): walk-in registration", walkInActs, "4 typed fields");
  reportActions("pilot (phone): set-up to the first patient", setupActs, "12 typed fields, 6 screens");
  expect(walkInActs.typed).toBeLessThanOrEqual(4);
  expect(setupActs.typed).toBeLessThanOrEqual(12);
  expect(setupActs.screens).toBeLessThanOrEqual(6);

  await startVisit(page, walkIn);
  await page.getByLabel("Diagnosis").fill("Type 2 diabetes mellitus");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  acts.start("newrx");
  await page.getByLabel("Add a medicine").fill("Metfor");
  await page.getByRole("option", { name: /^metformin 500 mg · TAB$/i }).first().click();
  await expect(page.getByTestId("rx-line")).toHaveCount(1);
  await page.getByTestId("rx-line").getByLabel("How often").selectOption("BD");
  await sign(page);
  const newRxActs = acts.stop("newrx");
  reportActions("pilot (phone): new prescription", newRxActs, "5 taps plus the search");
  expect(newRxActs.taps).toBeLessThanOrEqual(5);
  await page.getByRole("button", { name: "Finish visit" }).click();
  await expect(page.getByText("Visit finished").first()).toBeVisible();
  const link = hospitalStep<{ patientId: string; facilityId: string }>("clinic-link", walkIn);

  // The checklist ticks the patient and the prescription; the clinic's phone in Settings finishes it, and it's gone.
  await page.goto("/clinic");
  await expect(page.getByTestId("check-firstPatient")).toHaveAttribute("data-done", "true");
  await expect(page.getByTestId("check-firstPrescription")).toHaveAttribute("data-done", "true");
  await page.getByTestId("check-profile").getByRole("link").click();
  await page.waitForURL(/\/clinic\/settings/);
  await page.getByTestId("clinic-basics").getByLabel(/Clinic phone/).fill("+91 11 4100 2200");
  await page.getByTestId("clinic-basics").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.goto("/clinic");
  await expect(page.getByTestId("waiting-count")).toBeVisible();
  await expect(page.getByTestId("first-run-checklist")).toHaveCount(0);

  // 3. The repeat, from the Today board to signed: 3 taps, no typing.
  await page.getByLabel("Search by phone, name or ID").fill(walkIn);
  await page.locator("li", { hasText: walkIn }).getByRole("button", { name: "Give token" }).click();
  await expect(page.getByText(/^Token [A-Z]-\d+ given$/)).toBeVisible();
  acts.start("repeat");
  await startVisit(page, walkIn);
  await page.getByTestId("repeat-last").click();
  await expect(page.getByTestId("rx-line")).toHaveCount(1);
  await sign(page);
  const repeatActs = acts.stop("repeat");
  reportActions("pilot (phone): repeat prescription", repeatActs, "3 taps, no typing");
  expect(repeatActs.taps).toBeLessThanOrEqual(3);
  expect(repeatActs.typed).toBe(0);

  // 4. A lab order from this visit, counted (pick the lab, tick the test, send).
  const lab = hospitalStep<{ name: string; email: string }>("lab-new");
  await page.reload();
  const order = page.getByTestId("lab-order");
  acts.start("laborder");
  await order.getByTestId("lab-pick").selectOption({ label: `${lab.name}, New Delhi` });
  await order.locator("label", { hasText: "Glucose, fasting" }).getByTestId("lab-test").check();
  const sent = page.waitForResponse((r) => r.request().method() === "POST" && /\/api\/clinic\/visits\/[^/]+\/lab-orders$/.test(new URL(r.url()).pathname));
  await order.getByTestId("lab-send").click();
  const req = (await (await sent).json()) as { id: string };
  await expect(order.getByText("Sent to the lab.")).toBeVisible();
  const labActs = acts.stop("laborder");
  reportActions("pilot (phone): a lab order", labActs, "3 taps, no typing");
  expect(labActs.taps).toBeLessThanOrEqual(3);
  expect(labActs.typed).toBe(0);

  // The lab runs it and releases a critical value; the doctor is alerted on Today.
  const second = hospitalStep<{ email: string }>("pilot-second-doctor", link.facilityId);
  hospitalStep("pilot-lab-critical", req.id);
  hospitalStep("drain");
  await page.goto("/clinic");
  await expect(page.getByTestId("lab-alert").first()).toBeVisible();
  // Not opened in 15 minutes: escalated to the clinic's other doctor, who has it on their phone.
  hospitalStep("pilot-escalate");
  hospitalStep("drain");
  const other = await phoneAs(browser, second.email, f.password, "/clinic");
  await expect(other.getByTestId("lab-alert").first()).toBeVisible();
  await other.getByTestId("lab-alert").first().click();
  await other.waitForURL(/\/clinic\/visit\//);
  await expect(other.getByTestId("lab-critical-result")).toContainText("480");
  await other.context().close();

  // 5. "Send feedback": a masked picture, previewed, then sent.
  await page.goto("/clinic");
  await page.getByTestId("feedback-open").click();
  await page.getByTestId("feedback-text").fill("The lab list could show the nearest first");
  await page.getByTestId("feedback-shot").check();
  await expect(page.getByTestId("feedback-preview")).toBeVisible();
  const masked = await page.getByTestId("feedback-masked").evaluate((e) => (e as HTMLTemplateElement).content.textContent ?? e.innerHTML);
  expect(masked).not.toContain(walkIn);
  expect(masked).not.toContain("Pilot");
  const fb = page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/clinic/feedback");
  await page.getByTestId("feedback-send").click();
  expect((await fb).status()).toBe(200);
  await expect(page.getByTestId("feedback-status")).toContainText("Thank you");

  // 6. The getting-started sheet: this clinic's, in Hindi and English.
  await page.goto("/clinic/getting-started");
  await expect(page.getByTestId("sheet-hi")).toContainText(clinicName);
  await expect(page.getByTestId("sheet-hi")).toContainText("+91 11 4100 2200");
  await expect(page.getByTestId("sheet-en")).toContainText("Getting started with Aarogya");
  await expect(page.getByTestId("sheet-hi")).toContainText("Aarogya के साथ शुरुआत");
  await settled(page);
  const axe = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);

  // 7. The patient receives everything: the prescription by WhatsApp and in the app, and the lab report.
  const rxSent = () => {
    const sentRx = existsSync(WHATSAPP) ? readFileSync(WHATSAPP, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { to: string; template: string; text: string }) : [];
    return sentRx.filter((m) => m.template === "RX_READY" && m.to.replace(/\D/g, "").endsWith(f.patient.verifiedPhone.replace(/\D/g, "").slice(-10)) && !/metformin|diabetes/i.test(m.text));
  };
  await expect.poll(() => { hospitalStep("drain"); return rxSent().length; }, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
  const pat = await browser.newContext({ ...PHONE, extraHTTPHeaders: address() }).then((c) => c.newPage());
  await signIn(pat, "/patient/login", f.patient.email, f.password);
  await pat.waitForURL((u) => !u.pathname.includes("login"));
  await pat.goto("/patient/prescriptions");
  await expect(pat.getByText(clinicName).first()).toBeVisible();
  await expect(pat.getByText(/metformin/i).first()).toBeVisible();
  const notices = await pat.request.get("/api/patient/person/notifications?limit=30");
  const kinds = ((await notices.json()) as { notifications: { kind: string }[] }).notifications.map((n) => n.kind);
  expect(kinds).toContain("PRESCRIPTION_READY");
  expect(kinds).toContain("LAB_REPORT_READY");
  await pat.context().close();
});
