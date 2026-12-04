import { expect, test } from "@playwright/test";
import { fixture, signIn } from "./fixture";
import { hospitalStep } from "./steps";

/**
 * Flagship 4d — the ward tablet with the network cut (docs/OFFLINE_NURSING_DESIGN.md
 * §13.4): the nurse downloads her list; the network goes; she gives a dose,
 * records vitals and completes a task; meanwhile the charge nurse takes the
 * second dose over and gives it online, and the tablet, not knowing, records
 * it as given too. When the network is back the tablet syncs by itself: the
 * server has the dose at the time it was given, the vitals and the task, and
 * the double dose is in the charge nurse's queue.
 */
test("offline ward round: doses and vitals with the network cut, synced on reconnect; a double dose lands in the queue", async ({ page, context }) => {
  const f = fixture();
  const w = hospitalStep<{ name: string; patientId: string; encounterId: string; deviceId: string; drugName: string; d1: string; d2: string; dc: string; taskId: string; taskTitle: string }>("ward-device");
  await signIn(page, "/login", f.nurse.email, f.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));

  // Set up the tablet and download the list (online).
  await page.goto("/ward");
  await page.getByLabel("Device code").fill(w.deviceId);
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Download my list" }).click();
  const patient = page.getByRole("region", { name: w.name });
  await expect(patient).toBeVisible();
  await expect(page.getByTestId(`dose-${w.dc}`)).toContainText("Online only");

  // RAG Phase 6a: the AI is there online only (one click away per patient), and gone the moment the network goes.
  await expect(patient.getByRole("button", { name: "AI assistant (online)" })).toBeVisible();

  // The network goes.
  await context.setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: "Offline since" })).toContainText("Offline since"); // the second-factor banner is a status too (security wave 2)
  await expect(patient.getByRole("button", { name: "AI assistant (online)" })).toHaveCount(0);
  const givenAt = Date.now();
  await page.getByTestId(`dose-${w.d1}`).getByRole("button", { name: "Given" }).click();
  await expect(page.getByTestId(`dose-${w.d1}`)).toContainText("waiting to sync");
  await patient.getByRole("button", { name: "Record vitals" }).click();
  await patient.getByLabel("HR", { exact: true }).fill("88");
  await patient.getByLabel("SBP").fill("124");
  await patient.getByLabel("SpO2").fill("97");
  // Flagship 4d: the NEWS2 placeholder, labelled as such; an RR of 26 alone (a red score) would call the doctor.
  const ew = patient.getByTestId("early-warning");
  await expect(ew).toContainText("NEWS2 0 (3 of 7 recorded)");
  await expect(ew).toContainText("placeholder, pending clinical sign-off");
  await patient.getByLabel("RR", { exact: true }).fill("26");
  await expect(ew).toContainText("NEWS2 3 (4 of 7 recorded) · Call the doctor now");
  await patient.getByLabel("RR", { exact: true }).fill("");
  await patient.getByRole("button", { name: "Save vitals" }).click();
  await patient.getByRole("button", { name: "Done" }).click();

  // Meanwhile, online: the charge nurse takes the second dose over and gives it. The tablet doesn't know.
  hospitalStep("take-over-give", w.d2);
  await page.getByTestId(`dose-${w.d2}`).getByRole("button", { name: "Given" }).click();
  await expect(page.getByText("4 waiting to sync")).toBeVisible();

  // The network is back: the tablet syncs by itself.
  await context.setOffline(false);
  await expect(page.getByText(/Everything is synced/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/for the charge nurse to review/)).toBeVisible();

  await expect(async () => {
    const s = hospitalStep<{ d1: { status: string; administeredAt: string | null }; d2Given: number; vitals: (number | null)[]; task: string; conflicts: { kind: string; severity: string; status: string }[] }>("ward-state", JSON.stringify(w));
    expect(s.d1.status).toBe("GIVEN");
    // Recorded at the time it was given on the tablet, not when it synced.
    expect(Math.abs(Date.parse(s.d1.administeredAt!) - givenAt)).toBeLessThan(60_000);
    expect(s.vitals).toContain(88);
    expect(s.task).toBe("COMPLETED");
    expect(s.d2Given).toBe(2);
    expect(s.conflicts).toContainEqual({ kind: "POSSIBLE_DOUBLE_DOSE", severity: "CRITICAL", status: "OPEN" });
  }).toPass({ timeout: 30_000 });

  // The double dose is in the charge nurse's queue.
  await page.goto("/hospital-os/nurse/offline-queue");
  const item = page.getByTestId("conflict-POSSIBLE_DOUBLE_DOSE").filter({ hasText: w.name });
  await expect(item).toBeVisible();
  await expect(item).toContainText(w.drugName);
});

/**
 * Decision 3c — the locked tablet with the network cut. An online unlock with the password sets up the offline check
 * (the tablet keeps a verifier; the server never sees it). Offline, the tablet locks after 5 idle minutes (the clock is
 * fast-forwarded); a wrong password says how many tries are left, the right one unlocks it, and the dose recorded
 * offline is still waiting. Five wrong tries and it stays locked even for the right password, until it's online again;
 * then the online unlock works and everything syncs.
 */
test("offline ward: a locked tablet unlocks offline with the nurse's password; 5 wrong tries keep it locked until online", async ({ page, context }) => {
  test.setTimeout(240_000);
  const f = fixture();
  const w = hospitalStep<{ name: string; deviceId: string; d1: string }>("ward-device");
  // Its own client address (as staff-ai.spec.ts does), so this journey's sign-in and unlocks don't spend the suite's
  // shared per-address sign-in limit (30 in 15 minutes).
  await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.${200 + Math.floor(Math.random() * 50)}.7.1` });
  await page.clock.install();
  await signIn(page, "/login", f.nurse.email, f.password);
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  await page.goto("/ward");
  await page.getByLabel("Device code").fill(w.deviceId);
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Download my list" }).click();
  await expect(page.getByRole("region", { name: w.name })).toBeVisible();

  const locked = page.getByRole("heading", { name: "Tablet locked" });
  // The unlock form's own alert (the page can carry another, e.g. the offline notice).
  const unlockAlert = page.getByRole("form", { name: "Unlock the tablet" }).getByRole("alert");
  const unlockWith = async (secret: string) => {
    await page.getByLabel("Your password, or your authenticator code").fill(secret);
    await page.getByRole("button", { name: "Unlock" }).click();
  };
  const idle = async () => { await page.clock.fastForward("05:30"); await expect(locked).toBeVisible(); };

  // Online: lock, unlock with the password: that sets up the offline check.
  const issued = page.waitForResponse((r) => r.url().endsWith("/api/hospital/offline/verifier") && r.status() === 200);
  await idle();
  await unlockWith(f.password);
  await expect(locked).toHaveCount(0);
  const body = await (await issued).json();
  expect(Object.keys(body).sort()).toEqual(["expiresAt", "id", "keyLength", "logN", "p", "r", "salt"]);
  // The tablet derives the verifier (scrypt at the server's strength) and keeps it, encrypted, in its own store.
  await expect.poll(() => page.evaluate(() => new Promise<boolean>((resolve) => {
    const r = indexedDB.open("aarogya-ward");
    r.onsuccess = () => { const g = r.result.transaction("kv").objectStore("kv").get("offlineVerifier"); g.onsuccess = () => { resolve(!!g.result?.iv); r.result.close(); }; g.onerror = () => resolve(false); };
    r.onerror = () => resolve(false);
  })), { timeout: 30_000 }).toBe(true);

  // The network goes; a dose recorded offline; then idle: locked.
  await context.setOffline(true);
  await expect(page.getByRole("status").filter({ hasText: "Offline since" })).toContainText("Offline since"); // the second-factor banner is a status too (security wave 2)
  await page.getByTestId(`dose-${w.d1}`).getByRole("button", { name: "Given" }).click();
  await expect(page.getByTestId(`dose-${w.d1}`)).toContainText("waiting to sync");
  await idle();
  await expect(page.getByText("1 record(s) are waiting safely on this tablet.")).toBeVisible();
  await unlockWith("not my password");
  await expect(unlockAlert).toContainText("4 tries left offline", { timeout: 30_000 });
  await unlockWith(f.password);
  await expect(locked).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId(`dose-${w.d1}`)).toContainText("waiting to sync");

  // Five wrong tries: locked until online, even for the right password.
  await idle();
  for (let i = 0; i < 5; i++) {
    await unlockWith(`wrong ${i}`);
    await expect(page.getByRole("button", { name: "Unlock" })).toBeEnabled({ timeout: 30_000 });
  }
  await expect(unlockAlert).toContainText("stays locked until it's back online");
  await unlockWith(f.password);
  await expect(unlockAlert).toContainText("stays locked until it's back online", { timeout: 30_000 });
  await expect(locked).toBeVisible();

  // Online again: the online unlock works, and the dose recorded offline syncs.
  await context.setOffline(false);
  await unlockWith(f.password);
  await expect(locked).toHaveCount(0, { timeout: 30_000 });
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByText(/Everything is synced/)).toBeVisible({ timeout: 30_000 });
});
