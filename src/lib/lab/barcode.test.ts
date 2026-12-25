import { describe, expect, it } from "vitest";
import { CODE128_PATTERNS, code128Modules, code128Values } from "./barcode";

describe("Code 128 for sample labels", () => {
  it("has 107 distinct symbols, each 11 modules wide (the stop 13), alternating bar and space", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
    CODE128_PATTERNS.forEach((p, i) => expect(p.split("").reduce((s, d) => s + Number(d), 0)).toBe(i === 106 ? 13 : 11));
    // every symbol starts with a bar and has 3 bars (stop: 4), so bars add to an even width (the code's parity rule)
    CODE128_PATTERNS.slice(0, 106).forEach((p) => expect((Number(p[0]) + Number(p[2]) + Number(p[4])) % 2).toBe(0));
  });
  it("encodes in set B with the modulo-103 check symbol", () => {
    // Start B (104), "P"=48, "J"=42, "J"=42, "1"=17, "2"=18, "3"=19, "C"=35; check (104 + Σ value × position) mod 103.
    expect(code128Values("PJJ123C")).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55]);
    const m = code128Modules("LAB-1");
    expect(m.reduce((s, d) => s + d, 0)).toBe((1 + 5 + 1) * 11 + 13);
  });
  it("refuses what it can't print", () => {
    expect(() => code128Values("")).toThrow();
    expect(() => code128Values("नाम")).toThrow();
  });
});
