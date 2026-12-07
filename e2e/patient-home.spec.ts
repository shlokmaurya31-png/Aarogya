import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { fixture, signIn } from "./fixture";
import { hospitalStep } from "./steps";
import hi from "../src/lib/patient/pxI18n/hi";

/**
 * Patient experience — in Hindi, a patient looks after a parent (docs/PATIENT_EXPERIENCE_DESIGN.md §2–§4, §7):
 * the parent's clinic prescription, written out in Hindi (the medicine's name as written), a reminder turned on for
 * it that comes to the patient, and today's dose marked taken. Then the new screens pass axe in Hindi and Urdu.
 * (Adding the parent and booking their lab test are the Labs journey.)
 */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const setLanguage = (page: Page, code: string) => page.evaluate((c) => localStorage.setItem("aarogya-language", JSON.stringify({ state: { language: c }, version: 0 })), code);

test("patient experience: in Hindi, a parent's prescription, a reminder for it, and today's dose", async ({ page }) => {
  const f = fixture();
  const parent = hospitalStep<{ name: string; personId: string }>("px-parent");
  // Its own client address: the suite shares one, and sign-ins are limited per address (30 in 15 minutes).
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `10.41.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 250) + 1}` });
  await signIn(page, "/patient/login", f.patient.email, f.password);
  await page.waitForURL((u) => u.pathname === "/patient");
  await setLanguage(page, "hi");
  await page.goto("/patient");
  const home = page.getByTestId("person-home");
  await expect(home.getByText(hi["home.newForYou"])).toBeVisible();
  await home.getByTestId("family-member").filter({ hasText: parent.name }).click();
  await page.waitForURL(/\/patient\/prescriptions\?member=/);
  await expect(page.getByRole("heading", { name: hi["rx.title"] })).toBeVisible();
  const line = page.getByTestId("person-rx-line").filter({ hasText: "Metformin" });
  await expect(line.getByText(hi["freq.BD"], { exact: false })).toBeVisible();
  await expect(line.getByText(hi["timing.AFTER_FOOD"], { exact: false })).toBeVisible();
  await line.getByRole("button", { name: hi["rx.remind"] }).click();
  await expect(line.getByText(hi["rx.reminderOn"])).toBeVisible();

  hospitalStep("px-sweep", "09:05");
  await page.goto("/patient");
  const dose = page.getByTestId("dose").filter({ hasText: "Metformin" });
  await expect(dose).toContainText(parent.name);
  await dose.getByRole("button", { name: hi["rem.taken"] }).click();
  await expect(dose.getByText(hi["rem.markedTaken"])).toBeVisible();

  await page.goto("/patient/reminders");
  await expect(page.getByRole("heading", { name: hi["rem.title"] })).toBeVisible();
  await expect(page.getByText("Metformin")).toBeVisible();
});

test("patient experience: the new screens pass axe, Hindi and Urdu (right to left)", async ({ page }) => {
  const f = fixture();
  // Its own client address: the suite shares one, and sign-ins are limited per address (30 in 15 minutes).
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `10.41.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 250) + 1}` });
  await signIn(page, "/patient/login", f.patient.email, f.password);
  await page.waitForURL((u) => u.pathname === "/patient");
  for (const code of ["hi", "ur"]) {
    await setLanguage(page, code);
    for (const url of ["/patient", "/patient/prescriptions", "/patient/reminders", "/patient/hospital-records"]) {
      await page.goto(url);
      await expect(page.locator("main#main h1").first()).toBeVisible();
      if (url !== "/patient") await expect(page.locator("main#main [dir]").first()).toHaveAttribute("dir", code === "ur" ? "rtl" : "ltr");
      const r = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
      expect(r.violations.map((v) => `${url} ${code} ${v.id}: ${v.nodes.length}`)).toEqual([]);
    }
  }
});
