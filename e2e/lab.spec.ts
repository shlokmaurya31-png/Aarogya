import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { fixture, signIn } from "./fixture";
import { hospitalStep } from "./steps";
import { ActionCounter, reportActions } from "./actions";
import hi from "../src/lib/lab/i18n/hi";
import { settled } from "./settled";

/**
 * Labs — the browser journeys (docs/LAB_DESIGN.md §11):
 *   1. a doctor sets up a lab (timed), adds a technician; a clinic doctor orders a test from that lab and prints the
 *      requisition; the patient books a home collection for it; the lab accepts, the phlebotomist collects at home,
 *      the bench receives and enters a critical value, the pathologist verifies and releases and records the call;
 *      the report lands with the patient (it opens from the booking; "new for you") and with the doctor (the visit's results,
 *      marked critical, and the critical alert on their Today board);
 *   2. in Hindi, a patient books a lab test for their parent (as their proxy, with BOOK), and receives the report
 *      (the booking shows it ready; the parent's record shows the result);
 *   3. a collection centre (clinic pilot (d)): the lab adds it and puts its technician there; a doctor's order is routed
 *      to it; the centre collects, prints the barcode labels and sends the samples on a dispatch list; the lab receives
 *      them on the camera page (by the typed code, the fallback) and releases; the pathologist amends the result with a
 *      reason: marked Amended with the superseded value, and the doctor and the patient are told;
 *   4. the lab screens and the booking screen pass axe, in English and Urdu (right to left).
 */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const setLanguage = (page: Page, code: string) => page.evaluate((c) => localStorage.setItem("aarogya-language", JSON.stringify({ state: { language: c }, version: 0 })), code);

/** Its own client address per browser: the suite shares one, and sign-ins are limited to 30 per address in 15 minutes. */
let client = 0;
const ownAddress = () => ({ "x-forwarded-for": `10.43.${Math.floor(Math.random() * 200)}.${++client}` });

/** A print button opens the PDF in a new tab: check the link it opens is a PDF (fetched with the same session; a popup's
 *  own load can finish before a listener attaches), then close the tab. */
async function printsPdf(page: Page, click: () => Promise<void>, api: RegExp) {
  const answered = page.waitForResponse((r) => api.test(new URL(r.url()).pathname));
  const popup = page.waitForEvent("popup");
  await click();
  const [r, tab] = await Promise.all([answered, popup]);
  expect(r.status()).toBe(200);
  const { downloadUrl } = (await r.json()) as { downloadUrl: string };
  const pdf = await page.request.get(downloadUrl);
  expect(pdf.status()).toBe(200);
  expect(pdf.headers()["content-type"] ?? "").toContain("pdf");
  await tab.close();
}

async function as(browser: Browser, email: string, url: string, password: string) {
  const ctx = await browser.newContext({ extraHTTPHeaders: ownAddress() });
  const page = await ctx.newPage();
  await signIn(page, "/login", email, password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.goto(url);
  return page;
}

test("labs: a doctor's order, collected at home, a critical value, to the patient and the doctor with an alert", async ({ browser }) => {
  test.setTimeout(300_000);
  const f = fixture();
  const labName = `Sehgal Diagnostics ${f.tag}`;

  // 1. The pathologist sets up the lab, counted (AGENTS.md: in taps, typed fields and screens; the clinic's set-up
  //    budget, at most 12 typed fields and 6 screens, applies).
  const pathologist = hospitalStep<{ email: string }>("lab-doctor");
  const path = await as(browser, pathologist.email, "/lab/setup", f.password);
  const acts = await ActionCounter.attach(path);
  await path.reload();
  acts.start("lab-setup");
  await path.getByLabel("Lab name").fill(labName);
  await path.getByLabel("Address").fill("22 Hauz Khas Village");
  await path.getByLabel("Pincode", { exact: true }).fill("110016");
  await path.getByLabel(/Pincodes you collect from/).fill("110016, 110017");
  await path.getByRole("button", { name: "Set up the lab" }).click();
  await path.waitForURL((u) => u.pathname === "/lab");
  await expect(path.getByRole("heading", { name: "Waiting for you" })).toBeVisible();
  const labSetup = acts.stop("lab-setup");
  reportActions("lab set-up", labSetup, "12 typed fields, 6 screens");
  expect(labSetup.typed).toBeLessThanOrEqual(12);
  expect(labSetup.screens).toBeLessThanOrEqual(6);
  const tech = hospitalStep<{ email: string }>("lab-tech", pathologist.email);

  // 2. The clinic doctor orders FBS from this lab during a visit, and prints the requisition.
  const { encounterId } = hospitalStep<{ encounterId: string }>("lab-visit");
  const doc = await as(browser, f.clinic.doctor.email, `/clinic/visit/${encounterId}`, f.password);
  const order = doc.getByTestId("lab-order");
  await order.getByTestId("lab-pick").selectOption({ label: `${labName}, New Delhi` });
  await order.locator("label", { hasText: "Glucose, fasting" }).getByTestId("lab-test").check();
  await order.getByTestId("lab-send").click();
  await expect(order.getByText("Sent to the lab.")).toBeVisible();
  await expect(order.getByTestId("lab-req-status")).toHaveText("Waiting for the lab");
  await printsPdf(doc, () => order.getByRole("button", { name: "Print the requisition" }).click(), /^\/api\/clinic\/lab-orders\/[^/]+\/print$/);

  // 3. The patient books a home collection for the doctor's order.
  const pat = await as(browser, f.patient.email, "/patient/labs", f.password);
  await pat.getByTestId("doctor-order").filter({ hasText: labName }).getByTestId("book-order").click();
  await pat.getByTestId("book-pincode").fill("110016");
  await pat.getByTestId("book-home").check();
  await pat.getByTestId("book-address").fill(`Flat 3, Green Park Extension ${f.tag}, New Delhi`);
  await pat.getByTestId("book-submit").click();
  await expect(pat.getByText("Booked. The lab will confirm.")).toBeVisible();

  // 4. The lab accepts; the phlebotomist collects at home (today's visits), the bench receives and enters.
  const lab = await as(browser, tech.email, "/lab", f.password);
  const row = lab.getByTestId("lab-booking").filter({ hasText: "Glucose, fasting" });
  await expect(row).toContainText("Dr. Clinic");
  await row.getByRole("button", { name: "Accept" }).click();
  await lab.waitForURL(/\/lab\/accession\//);
  const accessionUrl = lab.url();
  const booking = hospitalStep<{ bookingId: string }>("lab-latest-booking", f.patient.email);
  hospitalStep("lab-slot-today", booking.bookingId);
  await lab.goto("/lab/visits");
  const visit = lab.getByTestId("home-visit").filter({ hasText: "Green Park Extension" });
  await expect(visit).toBeVisible();
  await visit.getByTestId("visit-collected").click();
  await expect(lab.getByTestId("home-visit")).toHaveCount(0);
  await lab.goto(accessionUrl);
  await lab.getByTestId("acc-received").click();
  await lab.getByTestId("acc-value").first().fill("452");
  await lab.getByTestId("acc-save").click();
  await expect(lab.getByText("452")).toBeVisible();
  await expect(lab.getByTestId("acc-release")).toHaveCount(0); // the technician can't release

  // 5. The pathologist verifies and releases; the value is critical; the call is recorded.
  await path.goto(accessionUrl);
  await path.getByTestId("acc-release").click();
  await expect(path.getByText("Report released.")).toBeVisible();
  await expect(path.getByTestId("acc-critical")).toBeVisible();
  await printsPdf(path, () => path.getByTestId("acc-print").click(), /^\/api\/lab\/accessions\/[^/]+\/pdf$/);
  await path.getByTestId("acc-call-doctor").click();
  await expect(path.getByText("Call recorded.")).toBeVisible();
  hospitalStep("drain");

  // 6. It lands with the doctor: the critical alert on the Today board, and the visit's result marked critical.
  await doc.goto("/clinic");
  await expect(doc.getByTestId("lab-alerts")).toBeVisible();
  await doc.getByTestId("lab-alert").first().click();
  await doc.waitForURL(new RegExp(`/clinic/visit/${encounterId}`));
  await expect(doc.getByTestId("lab-critical-result")).toContainText("452");
  await expect(doc.getByTestId("lab-req-status")).toHaveText("Report ready");

  // …and with the patient: the booking shows it ready, the signed report opens from it, and it's new for them.
  await pat.goto("/patient/labs");
  const mineRow = pat.getByTestId("my-lab-booking").filter({ hasText: labName }).first();
  await expect(mineRow.getByTestId("booking-status")).toHaveText("Report ready");
  await printsPdf(pat, () => mineRow.getByTestId("open-report").click(), /^\/api\/patient\/lab-bookings\/[^/]+\/report$/);
  await pat.goto("/patient");
  await expect(pat.getByTestId("new-card").filter({ hasText: "Your lab report is ready" }).first()).toBeVisible();
});

test("labs: in Hindi, a patient books a lab test for their parent and receives the report", async ({ page }) => {
  test.setTimeout(180_000);
  const f = fixture();
  const parent = hospitalStep<{ name: string; personId: string }>("px-parent");
  const lab = hospitalStep<{ name: string }>("lab-ensure");
  await page.context().setExtraHTTPHeaders(ownAddress());
  await signIn(page, "/patient/login", f.patient.email, f.password);
  await page.waitForURL((u) => u.pathname === "/patient");
  await setLanguage(page, "hi");
  await page.goto("/patient/labs");
  await expect(page.getByRole("heading", { name: hi["book.title"] })).toBeVisible();
  await page.getByTestId("book-for").selectOption({ label: parent.name });
  await page.getByTestId("book-lab").selectOption({ label: `${lab.name}, New Delhi` });
  await page.locator("label", { hasText: "Haemoglobin" }).getByTestId("book-test").check();
  await expect(page.getByText(hi["book.total"].split("{amount}")[0].trim(), { exact: false })).toBeVisible();
  await page.getByTestId("book-submit").click();
  await expect(page.getByText(hi["book.done"])).toBeVisible();
  await expect(page.getByTestId("my-lab-booking").first().getByTestId("booking-status")).toHaveText(hi["status.REQUESTED"]);

  // The lab runs it (its own journey is the one above), and the report reaches the parent's record.
  const b = hospitalStep<{ bookingId: string }>("lab-latest-booking", parent.personId);
  hospitalStep("lab-bench", b.bookingId);
  await page.reload();
  // After a reload the screen shows the person's own bookings: choose the parent again.
  await page.getByTestId("book-for").selectOption({ label: parent.name });
  const parentRow = page.getByTestId("my-lab-booking").filter({ hasText: lab.name }).first();
  await expect(parentRow.getByTestId("booking-status")).toHaveText(hi["status.REPORTED"]);
  // The proxy opens the parent's signed report (logged in the parent's access log; checked in lab-core).
  await printsPdf(page, () => parentRow.getByRole("button", { name: hi["book.openReport"] }).click(), /^\/api\/patient\/lab-bookings\/[^/]+\/report$/);
  // The proxy (VIEW and LABS) was told too: in their own notices, with no name or detail (clinic pilot (c)).
  const notices = await page.request.get("/api/patient/person/notifications?limit=20");
  const fam = ((await notices.json()) as { notifications: { kind: string; title: string; body: string }[] }).notifications.filter((n) => n.kind === "FAMILY_REPORT_READY");
  expect(fam.length).toBeGreaterThanOrEqual(1);
  expect(`${fam[0].title} ${fam[0].body}`).not.toContain(parent.name);
  const rec = await page.request.get(`/api/patient/members/${parent.personId}/record`);
  expect(rec.status()).toBe(200);
  expect(await rec.text()).toContain("12.4");
});

test("labs: a collection centre collects with barcode labels and dispatches; the lab receives by code; an amended result reaches the doctor and the patient", async ({ browser }) => {
  test.setTimeout(300_000);
  const f = fixture();
  const pathologist = hospitalStep<{ email: string }>("lab-new");
  const lab = await as(browser, pathologist.email, "/lab/settings", f.password);
  const tech = hospitalStep<{ email: string }>("lab-tech", pathologist.email);

  // The admin adds a centre and puts the technician there.
  const centreName = `Saket Collection ${f.tag}`;
  const add = lab.getByTestId("add-centre");
  await add.getByLabel("Centre name").fill(centreName);
  await add.getByLabel("Pincode").fill("110017");
  await add.getByRole("button", { name: "Add a centre" }).click();
  const centreRow = lab.getByTestId("lab-centre").filter({ hasText: centreName });
  await expect(centreRow).toBeVisible();
  await centreRow.getByLabel(`Add a lab team member to ${centreName} by email`).fill(tech.email);
  await centreRow.getByRole("button", { name: "Add" }).click();
  await expect(lab.getByText("Saved.").first()).toBeVisible();

  // A doctor's order: the lab accepts it and routes its collection to the centre.
  const { encounterId } = hospitalStep<{ encounterId: string }>("lab-visit");
  hospitalStep("lab-order-at", `${encounterId} ${pathologist.email}`);
  await lab.goto("/lab");
  await lab.getByTestId("lab-requisition").filter({ hasText: "Glucose, fasting" }).first().getByRole("button", { name: "Accept" }).click();
  await lab.waitForURL(/\/lab\/accession\//);
  const accessionUrl = lab.url();
  await lab.getByTestId("acc-route").selectOption({ label: centreName });
  await expect(lab.getByTestId("acc-routed")).toBeVisible();
  await expect(lab.getByTestId("acc-received")).toHaveCount(0);

  // The centre: collect, print the labels, send on a dispatch list (UHID and codes, no name).
  const centre = await as(browser, tech.email, "/lab/centre", f.password);
  const item = centre.getByTestId("centre-accession").filter({ hasText: "Glucose, fasting" }).first();
  await item.getByTestId("centre-collected").click();
  const labelsPdf = centre.context().waitForEvent("response", (r) => /\/api\/lab\/centre\/accessions\/[^/]+\/labels$/.test(new URL(r.url()).pathname));
  const popup = centre.waitForEvent("popup");
  await item.getByTestId("centre-labels").click();
  const [lr, tab] = await Promise.all([labelsPdf, popup]);
  expect(lr.status()).toBe(200);
  expect(lr.headers()["content-type"]).toContain("application/pdf");
  await tab.close();
  await item.getByTestId("centre-pick").check();
  await centre.getByTestId("centre-send").click();
  const list = centre.getByTestId("dispatch-list");
  await expect(list).toBeVisible();
  const sampleCode = ((await list.locator("td").first().textContent()) ?? "").split(" ")[0];
  expect(sampleCode).toMatch(/^LAB-\d{8}-[A-Z0-9]+$/);

  // The lab's receipt page (a full load: the only lab page allowed the camera). The typed code is the fallback.
  const recv = await lab.goto("/lab/receive");
  expect(recv?.headers()["permissions-policy"]).toContain("camera=(self)");
  await expect(lab.getByTestId("recv-dispatch").filter({ hasText: centreName })).toBeVisible();
  await lab.getByTestId("recv-code").fill(sampleCode.toLowerCase());
  await lab.getByTestId("recv-submit").click();
  await expect(lab.getByText(`Received ${sampleCode}.`)).toBeVisible();
  await expect(lab.getByTestId("recv-dispatch").filter({ hasText: centreName })).toHaveCount(0);

  // The bench enters 96; the pathologist releases, then amends to 104 with a reason.
  await lab.goto(accessionUrl);
  await lab.getByTestId("acc-value").first().fill("96");
  await lab.getByTestId("acc-save").click();
  await lab.getByTestId("acc-release").click();
  await expect(lab.getByText("Report released.")).toBeVisible();
  const amend = lab.getByTestId("acc-amend");
  await amend.getByLabel("Corrected result").fill("104");
  await amend.getByLabel("Reason for the amendment").fill("Transcription error at the bench");
  await amend.getByTestId("acc-amend-submit").click();
  await expect(lab.getByText("Amended. The patient and the ordering doctor are told; the earlier result is kept.")).toBeVisible();
  await expect(lab.getByTestId("acc-amended")).toBeVisible();
  await expect(lab.getByTestId("acc-superseded")).toContainText("96");
  await printsPdf(lab, () => lab.getByTestId("acc-print").click(), /^\/api\/lab\/accessions\/[^/]+\/pdf$/);
  hospitalStep("drain");

  // The ordering doctor's Today board has the amendment; the patient is told (no value, no reason).
  const doc = await as(browser, f.clinic.doctor.email, "/clinic", f.password);
  await expect(doc.getByTestId("lab-amended-alert").first()).toBeVisible();
  const pat = await as(browser, f.patient.email, "/patient", f.password);
  const card = pat.getByTestId("new-card").filter({ hasText: "Your lab report was updated" }).first();
  await expect(card).toBeVisible();
  await expect(card).not.toContainText("104");
});

test("labs: the lab and booking screens pass WCAG 2.2 AA (axe), English and Urdu (right to left)", async ({ browser }) => {
  const f = fixture();
  const pathologist = hospitalStep<{ email: string }>("lab-doctor");
  const page = await as(browser, pathologist.email, "/lab/setup", f.password);
  for (const lang of ["en", "ur"]) {
    await setLanguage(page, lang);
    await page.goto("/lab/setup");
    await expect(page.locator("main#main h1")).toBeVisible();
    if (lang === "ur") await expect(page.locator("main#main")).toHaveAttribute("dir", "rtl");
    await settled(page);
    const r = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
    expect(r.violations.map((v) => `/lab/setup ${lang} ${v.id}: ${v.nodes.length}`)).toEqual([]);
  }
  await setLanguage(page, "en");
  await page.goto("/lab/setup");
  await page.getByLabel("Lab name").fill(`Axe Lab ${f.tag}`);
  await page.getByLabel("Address").fill("1 Test Road");
  await page.getByLabel("Pincode", { exact: true }).fill("110016");
  await page.getByRole("button", { name: "Set up the lab" }).click();
  await page.waitForURL((u) => u.pathname === "/lab");
  for (const lang of ["en", "ur"]) {
    await setLanguage(page, lang);
    for (const url of ["/lab", "/lab/visits", "/lab/settings", "/lab/dashboard", "/lab/receive"]) {
      await page.goto(url);
      await page.waitForLoadState("networkidle");
      if (lang === "ur") await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await settled(page);
      const r = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
      expect(r.violations.map((v) => `${url} ${lang} ${v.id}: ${v.nodes.length}`)).toEqual([]);
    }
  }
  // The collection centre's screen (clinic pilot (d)): the admin adds a centre and is on its team.
  await setLanguage(page, "en");
  await page.goto("/lab/settings");
  await page.getByTestId("add-centre").getByLabel("Centre name").fill(`Axe Centre ${f.tag}`);
  await page.getByTestId("add-centre").getByLabel("Pincode").fill("110017");
  await page.getByRole("button", { name: "Add a centre" }).click();
  await expect(page.getByTestId("lab-centre")).toHaveCount(1);
  for (const lang of ["en", "ur"]) {
    await setLanguage(page, lang);
    await page.goto("/lab/centre");
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("centre-screen")).toBeVisible();
    await settled(page);
    const r = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
    expect(r.violations.map((v) => `/lab/centre ${lang} ${v.id}: ${v.nodes.length}`)).toEqual([]);
  }
  const pat = await as(browser, f.patient.email, "/patient/labs", f.password);
  for (const lang of ["en", "ur"]) {
    await setLanguage(pat, lang);
    await pat.goto("/patient/labs");
    await expect(pat.locator("main#main h1").first()).toBeVisible();
    await settled(pat);
    const r = await new AxeBuilder({ page: pat }).withTags(WCAG_22_AA).analyze();
    expect(r.violations.map((v) => `/patient/labs ${lang} ${v.id}: ${v.nodes.length}`)).toEqual([]);
  }
});
