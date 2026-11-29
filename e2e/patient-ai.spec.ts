import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { tAi } from "../src/lib/i18nAi";
import { PHRASES } from "../src/lib/rag/phrases";
import { fixture, signIn } from "./fixture";

/**
 * RAG Phase 6b — the patient surfaces' AI in the browser (mock models, synthetic data): the patient turns her AI on,
 * asks in Hindi about the report she uploaded and opens its citation; asks something her record doesn't hold ("no
 * record", saying what was searched); writes an urgent symptom (the fixed message only); acts for her elderly father
 * (allowed: his haemoglobin; refused: his medicines and his sensitive diagnosis, outside her labs-only grant); turns
 * her AI off (no AI). Each screen with an answer passes WCAG 2.2 AA (axe), in Hindi and in Urdu.
 */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
async function axe(page: Page, who: string) {
  const r = await new AxeBuilder({ page }).include("main").withTags(WCAG_22_AA).analyze();
  expect(r.violations.map((v) => `${who}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), "WCAG 2.2 AA").toEqual([]);
}
const setLanguage = (page: Page, code: string) => page.evaluate((c) => localStorage.setItem("aarogya-language", JSON.stringify({ state: { language: c }, version: 0 })), code);

async function askIn(within: Page | Locator, region: string, question: string, lang = "en") {
  const ai = within.getByRole("region", { name: region });
  await ai.locator("input[dir=auto]").fill(question);
  await ai.getByRole("button", { name: tAi("ai.ask", lang), exact: true }).click();
  return ai;
}

test("patient AI: Hindi question on her upload with a citation opened; no record; urgent; proxy allowed and refused; AI off", async ({ page }) => {
  test.setTimeout(180_000);
  const f = fixture();
  await signIn(page, "/patient/login", f.patient.email, f.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/patient/login"));

  // Hindi: turn the AI on (explained in Hindi), ask about the uploaded kidney report, open its citation.
  await page.goto("/patient/records");
  await setLanguage(page, "hi");
  await page.reload();
  await page.getByRole("button", { name: tAi("ai.turnOn", "hi") }).click();
  const titleHi = tAi("ai.panelTitle", "hi");
  const ai = await askIn(page, titleHi, "मेरी अपलोड की गई गुर्दे की रिपोर्ट में क्रिएटिनिन कितना है?", "hi");
  await expect(ai.getByText(PHRASES.hi.aiNotDiagnosis)).toBeVisible({ timeout: 30_000 });
  await expect(ai.locator("ol li sup").first()).toBeVisible();
  const opened = page.waitForResponse((r) => r.url().includes("/api/ai/sources/"));
  await ai.getByRole("button", { name: /^\[1\]/ }).click();
  expect((await opened).status()).toBe(200);
  await expect(ai.getByRole("region", { name: "[1]" })).not.toContainText(tAi("ai.cantOpen", "hi"));
  await axe(page, "patient AI, Hindi, an answer and its source");

  // No record, in plain language, saying what was searched.
  const none = await askIn(page, titleHi, "मेरी एमआरआई रिपोर्ट क्या कहती है?", "hi");
  await expect(none.getByText(PHRASES.hi.noRecord)).toBeVisible({ timeout: 30_000 });
  await expect(none.getByText(new RegExp(`^${PHRASES.hi.searched}`))).toBeVisible();

  // An urgent symptom: the fixed message only, marked pending clinical sign-off.
  const urgent = await askIn(page, titleHi, "मुझे सीने में बहुत तेज़ दर्द हो रहा है", "hi");
  await expect(urgent.getByText(PHRASES.hi.emergency)).toBeVisible({ timeout: 30_000 });
  await expect(urgent.locator("ol li")).toHaveCount(1);

  // Urdu: right to left, axe on a screen with an answer.
  await setLanguage(page, "ur");
  await page.reload();
  const titleUr = tAi("ai.panelTitle", "ur");
  const ur = await askIn(page, titleUr, "میرا ہیموگلوبن کتنا ہے؟", "ur");
  await expect(ur.getByText(PHRASES.ur.aiNotDiagnosis)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await axe(page, "patient AI, Urdu, an answer");

  // Acting for her elderly father (a labs-only grant with the AI): his haemoglobin, yes; his medicines and his
  // sensitive diagnosis, no.
  await setLanguage(page, "en");
  await page.goto("/patient/household");
  await page.getByRole("tab", { name: f.parent.name }).click();
  const acting = page.getByRole("region", { name: `Acting for ${f.parent.name}` });
  const member = tAi("ai.memberTitle", "en");
  const p1 = await askIn(acting, member, "What is his latest haemoglobin?");
  await expect(p1.getByText(/12\.6/).first()).toBeVisible({ timeout: 30_000 });
  const p2 = await askIn(acting, member, "Which medicines is he taking?");
  await expect(p2.getByText(PHRASES.en.noRecord)).toBeVisible({ timeout: 30_000 });
  await expect(p2.getByText("Searched: lab results.")).toBeVisible();
  await expect(p2).not.toContainText("Amlodipine");
  const p3 = await askIn(acting, member, "Is there a depression diagnosis on his record?");
  await expect(p3).not.toContainText(/depressive/i, { timeout: 30_000 });
  await axe(page, "proxy for a parent");

  // AI off: no AI at all, at once.
  await page.goto("/patient/records");
  await page.getByRole("button", { name: tAi("ai.turnOff", "en") }).click();
  await expect(page.getByRole("button", { name: tAi("ai.turnOn", "en") })).toBeVisible();
  await expect(page.getByRole("region", { name: tAi("ai.panelTitle", "en") }).locator("input[dir=auto]")).toHaveCount(0);
});
