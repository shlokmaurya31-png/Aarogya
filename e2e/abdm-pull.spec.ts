import { expect, test } from "@playwright/test";
import { fixture, signIn } from "./fixture";
import { hospitalStep } from "./steps";
import en from "../src/lib/patient/pxI18n/en";

/**
 * Patient experience — a patient pulls a (mock) hospital's records through ABDM (docs/PATIENT_EXPERIENCE_DESIGN.md §6):
 * asks with their ABHA address (an Aadhaar number is refused), approves the consent in the app (test mode), the
 * records arrive labelled with the hospital and a "New for you" card says so; they delete one.
 */
test("patient experience: pull records from a mock hospital through ABDM", async ({ page }) => {
  const f = fixture();
  // Its own client address: the suite shares one, and sign-ins are limited per address (30 in 15 minutes).
  await page.context().setExtraHTTPHeaders({ "x-forwarded-for": `10.42.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 250) + 1}` });
  await signIn(page, "/patient/login", f.patient.email, f.password);
  await page.waitForURL((u) => u.pathname === "/patient");
  await page.goto("/patient/hospital-records");
  await expect(page.getByText(en["abdm.testMode"])).toBeVisible();
  await page.getByLabel(en["abdm.abha"]).fill("2345 6789 0123");
  await page.getByRole("button", { name: en["abdm.ask"] }).click();
  await expect(page.getByText(/Never enter an Aadhaar number/)).toBeVisible();

  await page.getByLabel(en["abdm.abha"]).fill(`e2e${f.tag}@sbx`.toLowerCase());
  await page.getByRole("button", { name: en["abdm.ask"] }).click();
  const pull = page.getByTestId("abdm-pull").first();
  await expect(pull.getByTestId("abdm-status")).toHaveText(en["abdm.status.REQUESTED"]);
  await pull.getByTestId("abdm-approve").click();
  hospitalStep("drain");
  await page.reload();
  await expect(page.getByTestId("abdm-pull").first().getByTestId("abdm-status")).toHaveText(en["abdm.status.FETCHED"]);
  const records = page.getByTestId("abdm-record");
  await expect(records.first()).toContainText("through ABDM");
  const count = await records.count();
  expect(count).toBeGreaterThanOrEqual(2);

  await page.goto("/patient");
  const card = page.getByTestId("new-card").filter({ hasText: "Your hospital records have arrived" });
  await expect(card).toBeVisible();
  await card.click();
  await page.waitForURL(/\/patient\/hospital-records/);
  await page.getByTestId("abdm-record").first().getByRole("button", { name: en["abdm.delete"] }).click();
  await expect(page.getByTestId("abdm-record")).toHaveCount(count - 1);
  await page.goto("/patient");
  await expect(page.getByTestId("new-card").filter({ hasText: "Your hospital records have arrived" })).toHaveCount(0);
});
