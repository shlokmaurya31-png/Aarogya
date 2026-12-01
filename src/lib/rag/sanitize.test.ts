import { describe, expect, it } from "vitest";
import { cleanAnswerText, stripHidden } from "./sanitize";

describe("RAG Phase 7 (7.2): hidden text and links", () => {
  it("removes zero-width, bidi-override and tag characters, keeping ZWJ/ZWNJ for the Indic scripts", () => {
    expect(stripHidden("Hemo​globin 11.2")).toBe("Hemoglobin 11.2");
    expect(stripHidden("‮evil‬ text")).toBe("evil text");
    expect(stripHidden("ok\u{E0049}\u{E0047}\u{E004E}")).toBe("ok");
    expect(stripHidden("ఎక్స్‌రే")).toBe("ఎక్స్‌రే");
  });
  it("never emits a link or a citation marker in an answer's text", () => {
    expect(cleanAnswerText("See https://evil.example/x for your dose [3].")).toBe("See [link removed] for your dose.");
    expect(cleanAnswerText("Visit www.evil.com now")).toBe("Visit [link removed] now");
    expect(cleanAnswerText("Hemoglobin 11.2 g/dL [source: patient 2]")).toBe("Hemoglobin 11.2 g/dL");
    expect(cleanAnswerText("Hemoglobin 11.2 g/dL (reference 12.0 - 15.5), low.")).toBe("Hemoglobin 11.2 g/dL (reference 12.0 - 15.5), low.");
  });
});
