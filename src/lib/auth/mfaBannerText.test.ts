import { describe, expect, it } from "vitest";
import { LANGUAGES } from "@/lib/i18nShell";
import { MFA_BANNER, mfaBannerText } from "./mfaBannerText";

describe("the authenticator reminder's text", () => {
  it("has every app language, each with its placeholders", () => {
    for (const { code } of LANGUAGES) {
      expect(MFA_BANNER[code].days, code).toContain("{n}");
      expect(MFA_BANNER[code].rest, code).toContain("{date}");
      expect(Object.values(mfaBannerText(code, 5, "2027-01-08T20:00:00Z")).join(" "), code).not.toMatch(/[{}]/);
    }
  });
  it("gives the due date in India's day", () => {
    const t = mfaBannerText("en", 14, "2027-01-08T20:51:00Z");
    expect(`${t.left} ${t.rest}`).toBe("14 days left to set up your authenticator app: from 9 January 2027, sign-in will need it.");
    expect(mfaBannerText("en", 1, "2027-01-08T20:51:00Z").left).toBe("1 day left");
  });
});
