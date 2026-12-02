import { describe, expect, it } from "vitest";
import { DAY_MS, daysLeft, reminderEmail, reminderKindFor } from "./mfaReminders";

const now = new Date("2026-12-10T06:00:00Z");
const inDays = (d: number) => new Date(now.getTime() + d * DAY_MS);

describe("decision 3b: authenticator setup reminders", () => {
  it("is the 7-day reminder within the last week, the 1-day one within the last day, none otherwise", () => {
    expect(reminderKindFor(inDays(10), now)).toBeNull();
    expect(reminderKindFor(inDays(7.01), now)).toBeNull();
    expect(reminderKindFor(inDays(7), now)).toBe("D7");
    expect(reminderKindFor(inDays(1.5), now)).toBe("D7");
    expect(reminderKindFor(inDays(1), now)).toBe("D1");
    expect(reminderKindFor(inDays(0.01), now)).toBe("D1");
    expect(reminderKindFor(inDays(0), now)).toBeNull();
    expect(reminderKindFor(inDays(-1), now)).toBeNull();
  });
  it("counts whole days left, rounding up", () => {
    expect(daysLeft(inDays(13.2), now)).toBe(14);
    expect(daysLeft(inDays(0.2), now)).toBe(1);
    expect(daysLeft(inDays(-1), now)).toBe(0);
  });
  it("emails name the time and the way to set it up, and carry no code, link or secret", () => {
    for (const k of ["D7", "D1"] as const) {
      const m = reminderEmail(k, inDays(k === "D1" ? 1 : 7));
      expect(m.text).toMatch(/authenticator app/);
      expect(m.text).not.toMatch(/https?:\/\/|otpauth|secret|\b\d{6}\b/i);
    }
    expect(reminderEmail("D1", inDays(1)).subject).toMatch(/tomorrow/);
  });
});
