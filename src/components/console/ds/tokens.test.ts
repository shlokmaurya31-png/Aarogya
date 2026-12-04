import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/** Command centre §17.1: the console's colour tokens pass contrast in light and dark (WCAG 2.2: 4.5:1 text, 3:1 UI). */
const css = readFileSync(path.resolve(__dirname, "../../../app/globals.css"), "utf8");
function block(selectorStart: string): Record<string, string> {
  const i = css.indexOf(selectorStart);
  const body = css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
  return Object.fromEntries([...body.matchAll(/--cc-([a-z0-9-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
}
const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe.each([["light", "[data-console] {"], ["dark", '[data-theme="dark"] [data-console]']])("%s tokens", (_name, sel) => {
  const t = block(sel);
  it("are all defined", () => expect(Object.keys(t).length).toBeGreaterThanOrEqual(26));
  const text: [string, string, number][] = [
    ["ink", "surface", 15], ["ink-2", "surface", 7], ["ink-3", "surface", 4.5], ["ink-3", "surface-2", 4.5], ["ink-3", "bg", 4.5],
    ["accent", "surface", 4.5], ["accent", "bg", 4.5], ["accent-ink", "accent", 4.5], ["accent", "accent-tint", 4.5],
    ["good", "surface", 4.5], ["good", "good-tint", 4.5], ["warn", "surface", 4.5], ["warn", "warn-tint", 4.5],
    ["bad", "surface", 4.5], ["bad", "bad-tint", 4.5], ["info", "surface", 4.5], ["info", "info-tint", 4.5],
    ["focus", "surface", 3], ["focus", "bg", 3], ["line-strong", "surface", 1.4],
    ...["s1", "s2", "s3", "s4", "s5", "s6"].map((s) => [s, "surface", 3] as [string, string, number]),
  ];
  it.each(text)("%s on %s ≥ %d:1", (fg, bg, min) => expect(ratio(t[fg], t[bg])).toBeGreaterThanOrEqual(min));
});
