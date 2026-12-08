import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { fixture, signIn } from "./fixture";
import { hospitalStep } from "./steps";

/**
 * Clinic first — the doctor's day, timed against the simplicity budgets (docs/CLINIC_DESIGN.md §1):
 *   1. a verified doctor sets up a clinic (budget: under 10 minutes), gives a walk-in a token, sees them and
 *      prescribes; the patient claims the record and opts into WhatsApp; the patient comes back and the doctor writes
 *      a repeat prescription (budget: under 30 seconds, from "Start visit" to signed), prints it (the PDF opens), and
 *      the patient receives it by mock WhatsApp (a link that opens it) and in the app (their reports);
 *   2. a solo doctor at two clinics sees only each clinic's patients in each;
 *   3. the clinic screens pass WCAG 2.2 AA (axe), Urdu right to left.
 */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SETUP_BUDGET_MS = 10 * 60_000;
const REPEAT_BUDGET_MS = 30_000;
const WHATSAPP = path.join(process.cwd(), ".data", "outbox", "whatsapp.jsonl");

// Each test signs in from its own client address: the suite shares one, and sign-ins are limited to 30 per
// address in 15 minutes, so these sign-ins would otherwise push later specs over the limit.
let client = 0;
test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.44.${Math.floor(Math.random() * 200)}.${++client}` });
});

async function giveToken(page: Page, name: string, phone?: string) {
  await page.goto("/clinic");
  await page.getByLabel("Search by phone, name or ID").fill(name);
  const hit = page.locator("li", { hasText: name }).getByRole("button", { name: "Give token" });
  if (phone === undefined) await hit.click();
  else {
    await page.getByText("New patient", { exact: true }).click();
    await page.getByLabel("Full name").fill(name);
    await page.getByLabel("Age (years)").fill("58");
    await page.getByLabel("Mobile number").fill(phone);
    await page.locator("form").getByRole("button", { name: "Give token" }).click();
  }
  await expect(page.getByText(/^Token [A-Z]-\d+ given$/)).toBeVisible();
}

async function startVisit(page: Page, name: string) {
  await page.reload();
  // A returning patient has an earlier, finished token today too: take the one still waiting.
  const start = page.getByRole("button", { name: "Start visit" });
  await page.getByTestId("token-row").filter({ hasText: name }).filter({ has: start }).last().getByRole("button", { name: "Start visit" }).click();
  await page.waitForURL(/\/clinic\/visit\//);
  await expect(page.getByTestId("visit-patient")).toHaveText(name);
}

async function signAndOpenPdf(page: Page) {
  const popup = page.waitForEvent("popup");
  const signed = page.waitForResponse((r) => r.request().method() === "POST" && /\/api\/clinic\/visits\/[^/]+\/prescription$/.test(new URL(r.url()).pathname));
  await page.getByTestId("sign-print").click();
  const pdf = await popup;
  const sign = await signed;
  expect(sign.status()).toBe(200);
  // The popup opens the signed link; fetch the same link (a popup's own response can land before a listener attaches).
  const { downloadUrl } = (await sign.json()) as { downloadUrl: string };
  const res = await page.request.get(downloadUrl);
  expect(res.status()).toBe(200);
  await expect(page.getByTestId("rx-signed")).toBeVisible();
  return { pdf, res };
}

test("clinic: set up under 10 minutes, a walk-in, a repeat prescription under 30 seconds, printed, delivered by WhatsApp and in the app", async ({ page, context }) => {
  test.setTimeout(240_000);
  const f = fixture();
  const walkIn = `Walk-in ${f.tag}`;
  await signIn(page, "/login", f.clinic.doctor.email, f.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));

  // 1. Set-up, timed.
  const t0 = Date.now();
  await page.goto("/clinic");
  await page.waitForURL(/\/clinic\/setup/);
  await page.getByLabel("Clinic name").fill(`Sharma Clinic ${f.tag}`);
  await page.getByLabel("Address").fill("14 Malviya Nagar Market, Block A");
  await page.getByLabel("PIN code").fill("110017");
  await page.getByLabel("Latitude").fill("28.5355");
  await page.getByLabel("Longitude").fill("77.2100");
  await page.getByRole("button", { name: "Set up clinic" }).click();
  await page.waitForURL((u) => u.pathname === "/clinic");
  await expect(page.getByTestId("waiting-count")).toBeVisible();
  const setupMs = Date.now() - t0;
  test.info().annotations.push({ type: "timed", description: `clinic set-up ${setupMs} ms (budget ${SETUP_BUDGET_MS})` });
  console.log(`TIMED clinic set-up ${setupMs} ms (budget ${SETUP_BUDGET_MS})`);
  expect(setupMs).toBeLessThan(SETUP_BUDGET_MS);

  // 2. The first visit: a new walk-in, a prescription from search.
  await giveToken(page, walkIn, "9876501234");
  await startVisit(page, walkIn);
  await page.getByLabel("Diagnosis").fill("Essential hypertension");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByLabel("Add a medicine").fill("Amlodip");
  await page.getByRole("option", { name: /amlodipine/i }).first().click();
  await expect(page.getByTestId("rx-line")).toHaveCount(1);
  // A generic name carries no dose: the doctor enters it (the repeat below copies it).
  await page.getByTestId("rx-line").getByLabel("Dose").fill("1 tab");
  await signAndOpenPdf(page);
  await page.getByRole("button", { name: "Finish visit" }).click();
  await expect(page.getByText("Visit finished").first()).toBeVisible();

  // The patient claims this clinic's record and opts into WhatsApp (the Patient experience PR's flow).
  hospitalStep("clinic-link", walkIn);

  // 3. The repeat, timed from "Start visit" to signed.
  await giveToken(page, walkIn);
  const r0 = Date.now();
  await startVisit(page, walkIn);
  await page.getByTestId("repeat-last").click();
  await expect(page.getByTestId("rx-line")).toHaveCount(1);
  const { pdf, res } = await signAndOpenPdf(page);
  const repeatMs = Date.now() - r0;
  test.info().annotations.push({ type: "timed", description: `repeat prescription ${repeatMs} ms (budget ${REPEAT_BUDGET_MS})` });
  console.log(`TIMED repeat prescription ${repeatMs} ms (budget ${REPEAT_BUDGET_MS})`);
  expect(repeatMs).toBeLessThan(REPEAT_BUDGET_MS);
  // Printing: the signed PDF opens (a PDF, from the clinic's own storage link).
  expect(res.headers()["content-type"] ?? "").toContain("pdf");
  await pdf.close();

  // 4. Delivered: by mock WhatsApp, a link to this one prescription.
  hospitalStep("drain");
  const sent = existsSync(WHATSAPP) ? readFileSync(WHATSAPP, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { to: string; template: string; text: string }) : [];
  const rx = sent.filter((m) => m.template === "RX_READY" && m.to.replace(/\D/g, "").endsWith(f.patient.verifiedPhone.replace(/\D/g, "").slice(-10)));
  expect(rx.length).toBeGreaterThanOrEqual(1);
  expect(rx[rx.length - 1].text).not.toMatch(/amlodipine|hypertension/i);
  const link = /\/m\/[A-Za-z0-9_-]{40,60}/.exec(rx[rx.length - 1].text)![0];
  const phone = await context.newPage();
  await phone.goto(link);
  await phone.getByTestId("open-link").click();
  await expect(phone.getByTestId("link-opened")).toBeVisible();
  await expect(phone.getByText(`Sharma Clinic ${f.tag}`)).toBeVisible();
  await phone.close();

  // …and in the app: the "new prescription" notice (no medicine or diagnosis in it), then the prescription itself.
  await context.clearCookies();
  await signIn(page, "/patient/login", f.patient.email, f.password);
  await page.waitForURL((u) => !u.pathname.includes("login"));
  const notices = await page.request.get("/api/patient/person/notifications?limit=10");
  expect(notices.status()).toBe(200);
  const list = ((await notices.json()) as { notifications: { kind: string; title: string; body: string }[] }).notifications.filter((n) => n.kind === "PRESCRIPTION_READY");
  expect(list.length).toBeGreaterThanOrEqual(1);
  expect(`${list[0].title} ${list[0].body}`).not.toMatch(/amlodipine|hypertension/i);
  await page.goto("/patient/share");
  await expect(page.getByText("You have a new prescription").first()).toBeVisible();
  // The prescription itself, under this clinic's name, with the medicine as written.
  await page.goto("/patient/prescriptions");
  await expect(page.getByText(`Sharma Clinic ${f.tag}`).first()).toBeVisible();
  await expect(page.getByText(/amlodipine/i).first()).toBeVisible();
});

test("clinic: a solo doctor at two clinics sees only each clinic's patients in each", async ({ page }) => {
  const f = fixture();
  const s = f.clinic.solo;
  await signIn(page, "/login", s.email, f.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.goto("/clinic");
  const place = page.getByLabel("Working at");
  await place.selectOption(s.clinicOne);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("token-row").filter({ hasText: s.patientOne })).toHaveCount(1);
  await expect(page.getByText(s.patientTwo)).toHaveCount(0);
  await page.getByLabel("Working at").selectOption(s.clinicTwo);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("token-row").filter({ hasText: s.patientTwo })).toHaveCount(1);
  await expect(page.getByText(s.patientOne)).toHaveCount(0);
});

test("clinic: the clinic screens pass WCAG 2.2 AA (axe), in English and in Urdu right to left", async ({ page }) => {
  const f = fixture();
  await signIn(page, "/login", f.clinic.solo.email, f.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  for (const lang of ["en", "ur"] as const) {
    await page.goto("/clinic");
    await page.getByLabel(lang === "en" ? "Language" : /Language|زبان/).first().selectOption(lang);
    for (const p of ["/clinic", "/clinic/follow-ups", "/clinic/day", "/clinic/settings"]) {
      await page.goto(p);
      await page.waitForLoadState("networkidle");
      if (lang === "ur") await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      const axe = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
      expect(axe.violations.map((v) => `${p} [${lang}] ${v.id}: ${v.nodes.length}`)).toEqual([]);
    }
  }
});
