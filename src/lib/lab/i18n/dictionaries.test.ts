import { describe, expect, it } from "vitest";
import en from "./en";
import hi from "./hi";
import bn from "./bn";
import mr from "./mr";
import te from "./te";
import ta from "./ta";
import gu from "./gu";
import ur from "./ur";
import kn from "./kn";
import or from "./or";
import ml from "./ml";

const ALL = { hi, bn, mr, te, ta, gu, ur, kn, or, ml };
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("the lab screens' text in all 11 languages", () => {
  for (const [lang, d] of Object.entries(ALL)) {
    it(`${lang}: every key, translated, with the same placeholders`, () => {
      expect(Object.keys(d).sort()).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en) as (keyof typeof en)[]) {
        expect(d[k].trim().length, `${lang} ${k}`).toBeGreaterThan(0);
        expect(vars(d[k]), `${lang} ${k}`).toEqual(vars(en[k]));
      }
    });
  }
  it("is marked pending native review", async () => {
    for (const lang of Object.keys(ALL)) expect((await import(`./${lang}.ts`)).REVIEW).toMatch(/pending native review/);
  });
});
