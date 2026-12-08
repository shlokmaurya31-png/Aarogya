import { describe, expect, it } from "vitest";
import { SHEET, timingLines } from "./gettingStarted";

describe("getting-started sheet", () => {
  it("groups the clinic's sessions by hours, days in week order, in either language", () => {
    const blocks = [
      { dayOfWeek: 3, startMinute: 600, endMinute: 780 }, { dayOfWeek: 1, startMinute: 600, endMinute: 780 },
      { dayOfWeek: 1, startMinute: 1020, endMinute: 1200 }, { dayOfWeek: null, startMinute: 0, endMinute: 60 },
    ];
    expect(timingLines(blocks, "en")).toEqual(["Mon, Wed 10:00–13:00", "Mon 17:00–20:00"]);
    expect(timingLines(blocks, "hi")).toEqual(["सोम, बुध 10:00–13:00", "सोम 17:00–20:00"]);
  });
  it("has the same steps in Hindi and English", () => {
    expect(SHEET.hi.steps).toHaveLength(SHEET.en.steps.length);
  });
});
