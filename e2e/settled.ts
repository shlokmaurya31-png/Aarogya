import type { Page } from "@playwright/test";

/**
 * The screen as a person reads it: its data has arrived and its cards have finished fading in (`aarogya-rise`, under a
 * second). axe computes contrast from the opacity of the moment, so a scan taken mid-fade reports text that is about to
 * be readable. A text whose settled contrast is too low still fails.
 */
export async function settled(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState === "finished" || a.effect?.getComputedTiming().endTime === Infinity));
}
