import { describe, expect, it } from "vitest";
import { SHEET, timingLines } from "./gettingStarted";
import en from "./i18n/en";
import hi from "./i18n/hi";
import { keptFields } from "./screenshot";

describe("getting-started sheet", () => {
  it("groups the clinic's sessions by hours, days in week order, in either language", () => {
    const blocks = [
      { dayOfWeek: 3, startMinute: 600, endMinute: 780 }, { dayOfWeek: 1, startMinute: 600, endMinute: 780 },
      { dayOfWeek: 1, startMinute: 1020, endMinute: 1200 }, { dayOfWeek: null, startMinute: 0, endMinute: 60 },
    ];
    expect(timingLines(blocks, "en")).toEqual(["Mon, Wed 10:00–13:00", "Mon 17:00–20:00"]);
    expect(timingLines(blocks, "hi")).toEqual(["सोम, बुध 10:00–13:00", "सोम 17:00–20:00"]);
  });
  it("names the tabs as the app does, in both languages", () => {
    const all = (l: "en" | "hi") => SHEET[l].steps.join(" ");
    for (const k of ["nav.followUps", "nav.day"] as const) { expect(all("en")).toContain(en[k]); expect(all("hi")).toContain(hi[k]); }
    expect(all("hi")).toContain(hi["nav.today"]);
    expect(all("hi")).not.toMatch(/Today|Follow-ups|Day/);
  });
  it("has the same steps in Hindi and English", () => {
    expect(SHEET.hi.steps).toHaveLength(SHEET.en.steps.length);
  });
});

describe("the feedback picture", () => {
  it("leaves out the feedback form's own fields, so no typed text lands in another field", () => {
    const field = (name: string, inForm: boolean) => ({ name, closest: (q: string) => (inForm && q === "[data-feedback]" ? {} : null) });
    const live = [field("language", false), field("feedback text", true), field("search", false)];
    expect(keptFields(live, "[data-feedback]").map((f) => f.name)).toEqual(["language", "search"]);
    expect(keptFields(live)).toHaveLength(3);
  });
});

describe("team roles", () => {
  it("are translated in every language", async () => {
    for (const l of ["hi", "bn", "mr", "te", "ta", "gu", "ur", "kn", "or", "ml"]) {
      const d = (await import(`./i18n/${l}.ts`)).default as typeof en;
      for (const k of ["settings.roleDoctor", "settings.roleDesk", "rx.strength", "rx.strengthNeeded"] as const) expect(d[k], `${l} ${k}`).not.toBe(en[k]);
    }
  });
});
