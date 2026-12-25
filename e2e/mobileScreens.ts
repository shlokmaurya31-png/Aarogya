import { expect, type Page } from "@playwright/test";

/** Flagship 5, step 6 — the patient app's six busiest screens on a phone (docs/MOBILE_ACCESSIBILITY.md), and the Patient experience's three new ones. */
export const MOBILE_SCREENS: { name: string; path: string }[] = [
  { name: "home", path: "/patient" },
  { name: "timeline", path: "/patient/records" },
  { name: "upload", path: "/patient/documents" },
  { name: "booking", path: "/patient/doctors" },
  { name: "family switcher", path: "/patient/household" },
  { name: "insurance status", path: "/patient/insurance" },
  // Patient experience: every new screen inside the same budgets, and the same 11-language accessibility checks.
  { name: "prescriptions", path: "/patient/prescriptions" },
  { name: "reminders", path: "/patient/reminders" },
  { name: "hospital records", path: "/patient/hospital-records" },
  // Labs: the patient's booking screen (the lab's own screens are checked in lab.spec).
  { name: "lab booking", path: "/patient/labs" },
];

/** The clinic-first staff screens a doctor or desk uses on a phone (measured by perf:mobile as a clinic doctor). */
export const STAFF_MOBILE_SCREENS: { name: string; path: string }[] = [
  { name: "clinic today", path: "/clinic" },
  { name: "clinic follow-ups", path: "/clinic/follow-ups" },
  { name: "clinic day close", path: "/clinic/day" },
  { name: "clinic settings", path: "/clinic/settings" },
];

/** The lab's screens on a phone (measured by perf:mobile as the lab's pathologist). */
export const LAB_MOBILE_SCREENS: { name: string; path: string }[] = [
  { name: "lab work", path: "/lab" },
  { name: "lab home visits", path: "/lab/visits" },
  { name: "lab tests and team", path: "/lab/settings" },
  { name: "lab dashboard", path: "/lab/dashboard" },
];

/** The screen has drawn its heading and finished loading its data. */
export async function screenReady(page: Page, timeout?: number) {
  const main = page.locator("main#main");
  await expect(main.getByRole("heading").first()).toBeVisible({ timeout });
  await expect(main.getByText(/^Loading/)).toHaveCount(0, { timeout });
}
