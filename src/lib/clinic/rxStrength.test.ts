import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { carriedMedicines, linesWithoutStrength } from "./rxStrength";
import { RxEditor } from "@/components/clinic/RxEditor";

describe("a repeated prescription's strength", () => {
  const earlier = [{ inn: "Amlodipine" }, { inn: "Metformin", strength: "500 mg" }];
  it("a carried-over line with no strength can't be signed; one with a strength can", () => {
    expect(linesWithoutStrength(earlier, carriedMedicines(earlier))).toEqual([0]);
    expect(linesWithoutStrength([{ inn: "Amlodipine", strength: "5 mg" }, earlier[1]], carriedMedicines(earlier))).toEqual([]);
  });
  it("blank space isn't a strength, and re-adding the same medicine doesn't get round it", () => {
    expect(linesWithoutStrength([{ inn: " amlodipine ", strength: "  " }], carriedMedicines(earlier))).toEqual([0]);
  });
  it("a medicine added new isn't held up (some have no strength, like ORS)", () => {
    expect(linesWithoutStrength([{ inn: "Oral rehydration salts" }], carriedMedicines(earlier))).toEqual([]);
  });
});

describe("Repeat last", () => {
  const html = (canRepeat: boolean) => renderToStaticMarkup(createElement(RxEditor, { encounterId: "e1", canRepeat, signed: false, finished: false, onSigned: vi.fn() }));
  it("shows only when there is an earlier prescription to repeat", () => {
    expect(html(true)).toContain("Repeat last");
    expect(html(false)).not.toContain("Repeat last");
  });
});
