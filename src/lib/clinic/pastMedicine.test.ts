import { describe, expect, it } from "vitest";
import { LANGUAGES, type LanguageCode } from "@/lib/i18nShell";
import type { SharedDict } from "@/lib/sharing/labels";
import px from "@/lib/patient/pxI18n/en";
import en from "@/lib/sharing/i18n/en";
import { FREQUENCIES } from "./prescriptions";
import { pastMedicine } from "./pastMedicine";

const dict = async (l: LanguageCode): Promise<SharedDict> => (l === "en" ? en : (await import(`../sharing/i18n/${l}.ts`)).default);
const pxDict = async (l: LanguageCode): Promise<Record<string, string>> => (l === "en" ? px : (await import(`../patient/pxI18n/${l}.ts`)).default);

describe("an earlier visit's medicine, as the doctor reads it", () => {
  it("says how often in words, with the code in brackets", () => {
    expect(pastMedicine(en, { drugName: "Amlodipine", dose: "5 mg, 1", frequency: "OD", durationDays: 30 })).toBe("Amlodipine 5 mg, 1, once a day (OD) × 30");
    expect(pastMedicine(en, { drugName: "Metformin", dose: "500 mg, 1", frequency: "BD", durationDays: null })).toBe("Metformin 500 mg, 1, twice a day (BD)");
    expect(pastMedicine(en, { drugName: "Metformin", dose: "500 mg", frequency: "every 6 hours", durationDays: null })).toBe("Metformin 500 mg, every 6 hours");
  });
  it("does so for every frequency in every language, each in its own words", async () => {
    for (const { code } of LANGUAGES) {
      const d = await dict(code);
      for (const f of FREQUENCIES) {
        const text = pastMedicine(d, { drugName: "X", dose: "1", frequency: f, durationDays: null });
        expect(text, `${code} ${f}`).toMatch(new RegExp(`^X 1, .+ \\(${f}\\)$`));
        if (code !== "en") expect(text, `${code} ${f}`).not.toContain(en[`freq.${f}`]);
      }
    }
  });
  it("says a strength that wasn't recorded, in every language, for the doctor and the patient", async () => {
    for (const { code } of LANGUAGES) {
      const d = await dict(code), p = await pxDict(code);
      expect(d["ui.noStrength"]?.length, code).toBeGreaterThan(5);
      expect(pastMedicine(d, { drugName: "Amlodipine", dose: "1", noStrength: true, frequency: "OD", durationDays: 30 }), code).toContain(`Amlodipine, ${d["ui.noStrength"]}, 1`);
      expect(p["rx.noStrength"], code).toBe(d["ui.noStrength"]);
      if (code !== "en") expect(d["ui.noStrength"], code).not.toBe(en["ui.noStrength"]);
    }
  });
});
