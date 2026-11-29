import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { fixture, signIn } from "./fixture";

/**
 * RAG Phase 6a — the AI on the staff surfaces, one journey per surface
 * (doctor, nurse, lab, pharmacy, command centre, billing). Each asks, sees the
 * answer with its labels and its sources in a labelled group, opens a citation
 * (through GET /api/ai/sources/:id), and sees a "no record" answer that says
 * what was searched. Each screen, with an answer on it, passes WCAG 2.2 AA
 * (axe). Mock providers, synthetic data.
 */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function axe(page: Page, who: string) {
  const r = await new AxeBuilder({ page }).include("main").withTags(WCAG_22_AA).analyze();
  expect(r.violations.map((v) => `${who}: ${v.id} (${v.impact}) ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`), "WCAG 2.2 AA").toEqual([]);
}

// Each journey's sign-in comes from its own client address (as the HTTP gates' logins do), so this file's seven
// sign-ins don't spend the shared per-address sign-in limit (30 in 15 minutes) the rest of the suite relies on.
let client = 0;
const block = 40 + Math.floor(Math.random() * 150);
async function as(browser: Browser, email: string, path: string): Promise<Page> {
  const f = fixture();
  client += 1;
  const page = await (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": `10.${block}.6.${client}` } })).newPage();
  await signIn(page, "/login", email, f.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.goto(path);
  return page;
}

async function ask(panel: Locator, tool: string | null, question: string | null) {
  if (tool) await panel.getByRole("button", { name: tool, exact: true }).click();
  if (question !== null) {
    await panel.getByRole("textbox", { name: "Question" }).fill(question);
    await panel.getByRole("button", { name: "Ask", exact: true }).click();
  } else {
    await panel.getByRole("button", { name: "Generate", exact: true }).click();
  }
}

/** An answer group: its labels, a cited line, and the first citation opened through the sources route. */
async function answeredAndCited(page: Page, panel: Locator, group: string, expectText: string | RegExp) {
  const g = panel.getByRole("region", { name: group });
  await expect(g).toBeVisible({ timeout: 30_000 });
  await expect(g.getByText("AI-generated, verify before acting")).toBeVisible();
  await expect(g.getByRole("listitem").filter({ hasText: expectText }).first()).toBeVisible();
  const opened = page.waitForResponse((r) => r.url().includes("/api/ai/sources/") && r.request().method() === "GET");
  await g.getByRole("button", { name: /^\[1\]/ }).click();
  expect((await opened).status()).toBe(200);
  await expect(g.getByRole("region", { name: "Source 1" })).not.toContainText("can't open this source");
  return g;
}

async function noRecord(panel: Locator, group: string, headline: string) {
  const g = panel.getByRole("region", { name: group });
  await expect(g.getByText(headline)).toBeVisible({ timeout: 30_000 });
  await expect(g.getByText(/^Searched: /)).toBeVisible();
}

test("doctor: chart Q&A with its record source opened, the approved documents as their own group, a 'no record' answer; visit brief; axe", async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const page = await as(browser, f.doctor.email, `/hospital-os/doctor/patients/${f.patient.patientId}`);
  const panel = page.getByRole("region", { name: "AI assistant (cited, advisory)" });
  await ask(panel, "Ask about the chart", "Latest hemoglobin?");
  await answeredAndCited(page, panel, "From this patient's record", "10.4");
  await expect(panel.getByText("pending clinical sign-off").first()).toBeVisible();
  // Step 6.1: the same question to the approved documents, separately; the record says it has nothing.
  await panel.getByLabel(/Also search approved documents/).check();
  await ask(panel, null, "When are blood cultures taken in sepsis?");
  await noRecord(panel, "From this patient's record", "No record of this.");
  await answeredAndCited(page, panel, "From approved documents (not about this patient)", "before the first antibiotic dose");
  await axe(page, "doctor chart, answers on screen");
  await ask(panel, "Visit brief", null);
  await expect(panel.getByRole("region", { name: "From this patient's record" })).toBeVisible({ timeout: 30_000 });
  await page.goto("/hospital-os/doctor");
  const docs = page.getByRole("region", { name: "Approved documents (AI, cited)" });
  await ask(docs, null, "What is our MRI safety checklist?");
  await noRecord(docs, "From approved documents (not about this patient)", "Not in the approved documents.");
  await axe(page, "doctor workspace");
});

test("nurse: the handoff with a source opened, chart Q&A 'no record'; axe", async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const page = await as(browser, f.nurse.email, `/hospital-os/nurse/patients/${f.patient.patientId}`);
  const panel = page.getByRole("region", { name: "AI assistant (cited, advisory)" });
  await ask(panel, "Nurse handoff", null);
  await answeredAndCited(page, panel, "From this patient's record", /Penicillin|Hemoglobin|10\.4/);
  await ask(panel, "Ask about the chart", "When was the urinary catheter inserted?");
  await noRecord(panel, "From this patient's record", "No record of this.");
  await axe(page, "nursing workspace");
});

test("lab: a critical-value lookup from the approved documents, opened; a 'no record' answer; axe", async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const page = await as(browser, f.labTech.email, "/hospital-os/lab");
  const panel = page.getByRole("region", { name: "AI for the lab: result explanations and lookups (cited, advisory)" });
  await ask(panel, "Critical-value lookup", "What is the critical value for potassium?");
  await answeredAndCited(page, panel, "From approved documents (not about this patient)", "6.0 mEq/L");
  await ask(panel, "Explain a result type", "How do we dispose of radioactive waste?");
  await noRecord(panel, "From approved documents (not about this patient)", "Not in the approved documents.");
  await axe(page, "lab");
});

test("pharmacy: formulary knowledge, opened; a 'no record' answer; axe", async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const page = await as(browser, f.pharmacist.email, "/hospital-os/pharmacy");
  const panel = page.getByRole("region", { name: "AI for pharmacy: formulary and SOPs (cited, advisory)" });
  await ask(panel, null, "How is unopened insulin stored?");
  await answeredAndCited(page, panel, "From approved documents (not about this patient)", "2 to 8 °C");
  await ask(panel, null, "How are chemotherapy spills cleaned up?");
  await noRecord(panel, "From approved documents (not about this patient)", "Not in the approved documents.");
  await axe(page, "pharmacy");
});

test("command centre: the live state, its source read again; a 'no record' answer; axe", async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const page = await as(browser, f.desk.email, "/hospital-os/command-center");
  const panel = page.getByRole("region", { name: "Ask the live hospital state (AI, read just now)" });
  await ask(panel, "Ask the live state", "How many beds are free?");
  await answeredAndCited(page, panel, "Live hospital state", /beds available/);
  await ask(panel, "Ask the live state", "What is the weather in Pune?");
  await noRecord(panel, "Live hospital state", "Not in the live hospital state.");
  await axe(page, "command centre");
});

test("billing: billing documents, opened; a 'no record' answer; axe; the administrator's usage page has its own panel", async ({ browser }) => {
  test.setTimeout(120_000);
  const f = fixture();
  const page = await as(browser, f.billing.email, "/hospital-os/billing");
  const panel = page.getByRole("region", { name: "Billing documents (AI, cited, advisory)" });
  await ask(panel, null, "When is the cashless pre-authorisation sent?");
  await answeredAndCited(page, panel, "From approved documents (not about this patient)", "within 24 hours");
  await ask(panel, null, "What is the refund policy for cancelled procedures?");
  await noRecord(panel, "From approved documents (not about this patient)", "Not in the approved documents.");
  await axe(page, "billing");
  const admin = await as(browser, f.desk.email, "/hospital-os/ai-usage");
  await expect(admin.getByRole("region", { name: "Admin and billing documents (AI, cited, advisory)" })).toBeVisible();
  await expect(admin.getByRole("link", { name: "AI usage report" })).toBeVisible();
});
