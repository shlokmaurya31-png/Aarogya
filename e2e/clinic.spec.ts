import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { fixture, signIn } from "./fixture";
import { hospitalStep } from "./steps";
import { ActionCounter, reportActions } from "./actions";
import { settled } from "./settled";

/**
 * Clinic first — the doctor's day, counted against the action budgets (AGENTS.md: taps, typed fields and screens):
 *   1. a verified doctor sets up a clinic (to the first patient: at most 12 typed fields and 6 screens), registers a
 *      walk-in (at most 4 typed fields), sees them and prescribes a common medicine (at most 5 taps plus the search);
 *      the patient claims the record and opts into WhatsApp; the patient comes back and the doctor writes a repeat
 *      prescription (at most 3 taps and no typing, from the Today board to signed), prints it (the PDF opens), and
 *      the patient receives it by mock WhatsApp (a link that opens it) and in the app (their reports);
 *   2. a solo doctor at two clinics sees only each clinic's patients in each;
 *   3. the clinic screens pass WCAG 2.2 AA (axe), Urdu right to left.
 */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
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
    // What was typed in the search is already the name: not asked twice.
    await expect(page.getByLabel("Full name")).toHaveValue(name);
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

test("clinic: set-up, a walk-in, a new and a repeat prescription within their action budgets, printed, delivered by WhatsApp and in the app", async ({ page, context }) => {
  test.setTimeout(240_000);
  const f = fixture();
  const walkIn = `Walk-in ${f.tag}`;
  // On a phone, the clinic's location comes from the phone (one tap), not typed coordinates.
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 28.5355, longitude: 77.21 });
  const acts = await ActionCounter.attach(page, ["medicineSearch"]);
  await signIn(page, "/login", f.clinic.doctor.email, f.password);

  // 1. Set-up, counted (to the first patient's token). A doctor with no clinic lands on its set-up.
  await page.waitForURL(/\/clinic\/setup/);
  acts.start("setup");
  await page.getByLabel("Clinic name").fill(`Sharma Clinic ${f.tag}`);
  await page.getByLabel("Address").fill("14 Malviya Nagar Market, Block A");
  await page.getByLabel("PIN code").fill("110017");
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(page.getByText("Location set")).toBeVisible();
  await page.getByRole("button", { name: "Set up clinic" }).click();
  await page.waitForURL((u) => u.pathname === "/clinic");
  await expect(page.getByTestId("waiting-count")).toBeVisible();

  // 2. The first visit: a new walk-in, a prescription from search.
  acts.start("walkin");
  await giveToken(page, walkIn, "9876501234");
  const walkInActs = acts.stop("walkin");
  reportActions("walk-in registration", walkInActs, "4 typed fields");
  expect(walkInActs.typed).toBeLessThanOrEqual(4);
  const setupActs = acts.stop("setup");
  reportActions("clinic set-up to the first patient", setupActs, "12 typed fields, 6 screens");
  expect(setupActs.typed).toBeLessThanOrEqual(12);
  expect(setupActs.screens).toBeLessThanOrEqual(6);
  await startVisit(page, walkIn);
  await page.getByLabel("Diagnosis").fill("Essential hypertension");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByTestId("sign-print")).toBeVisible();
  await expect(page.getByTestId("repeat-last")).toHaveCount(0); // nothing to repeat yet
  acts.start("newrx");
  await page.getByLabel("Add a medicine").fill("Amlodip");
  // The generic in its listed strength: a tablet, so the dose starts at 1 and nothing is typed; once a day.
  await page.getByRole("option", { name: /^amlodipine 5 mg · TAB$/i }).first().click();
  await expect(page.getByTestId("rx-line")).toHaveCount(1);
  await expect(page.getByTestId("rx-line").getByLabel("Dose")).toHaveValue("1");
  await page.getByTestId("rx-line").getByLabel("How often").selectOption("OD");
  await signAndOpenPdf(page);
  const newRxActs = acts.stop("newrx");
  reportActions("new prescription, a common medicine", newRxActs, "5 taps plus the search");
  expect(newRxActs.taps).toBeLessThanOrEqual(5);
  expect(newRxActs.typed).toBe(0);
  await page.getByRole("button", { name: "Finish visit" }).click();
  await expect(page.getByText("Visit finished").first()).toBeVisible();

  // The patient claims this clinic's record and opts into WhatsApp (the Patient experience PR's flow).
  hospitalStep("clinic-link", walkIn);

  // 3. The repeat, counted from the Today board to signed.
  await giveToken(page, walkIn);
  acts.start("repeat");
  await startVisit(page, walkIn);
  await page.getByTestId("repeat-last").click();
  await expect(page.getByTestId("rx-line")).toHaveCount(1);
  const { pdf, res } = await signAndOpenPdf(page);
  const repeatActs = acts.stop("repeat");
  reportActions("repeat prescription", repeatActs, "3 taps, no typing");
  expect(repeatActs.taps).toBeLessThanOrEqual(3);
  expect(repeatActs.typed).toBe(0);
  // Printing: the signed PDF opens (a PDF, from the clinic's own storage link).
  expect(res.headers()["content-type"] ?? "").toContain("pdf");
  await pdf.close();

  // An older prescription, from before strengths were saved: repeating it asks for the strength, highlighted, first.
  hospitalStep("rx-old-strength", walkIn);
  await giveToken(page, walkIn);
  await startVisit(page, walkIn);
  await expect(page.locator("li strong", { hasText: /^\d{1,2} \p{L}{3,4} \d{4}$/u }).first()).toBeVisible(); // an earlier visit's date, day first
  await expect(page.getByText(/, strength not recorded, 1, (once|twice) a day \((OD|BD)\)/).first()).toBeVisible();
  await page.getByTestId("repeat-last").click();
  await expect(page.getByTestId("strength-needed")).toContainText("The earlier prescription has no strength saved.");
  await expect(page.getByLabel("Strength")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("sign-print")).toBeDisabled();
  await page.getByTestId("strength-needed").getByRole("button", { name: "5 mg", exact: true }).click();
  await expect(page.getByLabel("Strength")).toHaveValue("5 mg");
  await expect(page.getByTestId("strength-needed")).toHaveCount(0);
  await expect(page.getByTestId("sign-print")).toBeEnabled();

  // 4. Delivered: by mock WhatsApp, a link to this one prescription.
  // The send follows the outbox drain; wait for it rather than reading the file once.
  const rxSent = () => {
    hospitalStep("drain");
    const sent = existsSync(WHATSAPP) ? readFileSync(WHATSAPP, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { to: string; template: string; text: string }) : [];
    return sent.filter((m) => m.template === "RX_READY" && m.to.replace(/\D/g, "").endsWith(f.patient.verifiedPhone.replace(/\D/g, "").slice(-10)));
  };
  await expect.poll(() => rxSent().length, { timeout: 30_000 }).toBeGreaterThanOrEqual(1);
  const rx = rxSent();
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
      await settled(page);
      const axe = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
      expect(axe.violations.map((v) => `${p} [${lang}] ${v.id}: ${v.nodes.length}`)).toEqual([]);
    }
  }
});

test("clinic: sign-out is on every screen, desktop and phone, and a screen left open for 30 minutes goes to sign-in", async ({ page }) => {
  const f = fixture();
  const s = f.clinic.solo;
  await page.clock.install();
  await signIn(page, "/login", s.email, f.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  for (const size of [{ width: 360, height: 640 }, { width: 1280, height: 800 }]) {
    await page.setViewportSize(size);
    for (const p of ["/clinic", "/clinic/follow-ups", "/clinic/day", "/clinic/settings"]) {
      await page.goto(p);
      await expect(page.getByRole("button", { name: "Sign out" })).toBeInViewport();
    }
  }
  // Today refreshes itself, and says so: those requests don't keep the session alive (verify-postgres-auth-asvs A4b).
  await page.goto("/clinic");
  await expect(page.getByTestId("token-row").first()).toBeVisible();
  const poll = page.waitForRequest((r) => r.url().endsWith("/api/clinic/today") && !!r.headers()["x-aarogya-background"]);
  await page.clock.runFor(21_000);
  await poll;
  // The session has ended: the screen, untouched for 30 minutes, doesn't stay up. The cookie goes, rather than a
  // mocked answer: the service worker makes this request itself, so page.route never sees it.
  await page.context().clearCookies();
  await page.clock.runFor(31 * 60_000);
  await expect(page).toHaveURL(/\/hospital-os\/login/);
  await expect(page.getByText(s.patientOne)).toHaveCount(0);

  // Signing out ends the session: going back, or opening Clinic again, shows the sign-in page.
  await signIn(page, "/login", s.email, f.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.goto("/clinic");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/hospital-os\/login/);
  expect((await page.request.get("/api/clinic/today")).status()).toBe(401);
  await page.goto("/clinic");
  await page.waitForURL(/\/hospital-os\/login/);
});
