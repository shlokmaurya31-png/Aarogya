import { describe, expect, it } from "vitest";
import { launchItemsFromDocs } from "./launchDocs";

describe("launch trackers from the docs", () => {
  it("a checklist row marked (non-blocking) doesn't block launch; the others do", async () => {
    const items = (await launchItemsFromDocs()).filter((i) => i.tracker === "CHECKLIST");
    const map = items.find((i) => /drawn map of India/i.test(i.title));
    expect(map?.blocking).toBe(false);
    expect(items.filter((i) => i !== map).every((i) => i.blocking)).toBe(true);
    expect(items.length).toBeGreaterThan(30);
  });
});
