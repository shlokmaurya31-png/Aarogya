import type { Page } from "@playwright/test";

/**
 * The screen as a person reads it: its cards have finished fading in (`aarogya-rise`, under a second). Wait for the
 * screen's data first. axe computes contrast from the opacity of the moment, so a scan taken mid-fade reports text that is about to
 * be readable. A text whose settled contrast is too low still fails.
 */
export async function settled(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState === "finished" || a.effect?.getComputedTiming().endTime === Infinity));
}
