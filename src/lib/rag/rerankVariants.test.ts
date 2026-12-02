import { describe, expect, it } from "vitest";
import { rerankBest, rerankVariants } from "./lexicon";

describe("Decision 2d: romanised questions reranked through the concept lexicon", () => {
  it("a romanised question gets one variant per script with its concept's names", () => {
    const v = rerankVariants("dast hone par kya dein");
    expect(v[0]).toBe("dast hone par kya dein");
    expect(v.some((x) => x.includes("दस्त"))).toBe(true);
    expect(v.length).toBeGreaterThan(2);
  });
  it("the added romanised forms count as romanised (manjal kamalai)", () => {
    expect(rerankVariants("manjal kamalai parisodhanai").some((x) => x.includes("மஞ்சள் காமாலை"))).toBe(true);
  });
  it("an English, a native-script, or a concept-free question is unchanged", () => {
    expect(rerankVariants("What is the dose of paracetamol for fever?")).toEqual(["What is the dose of paracetamol for fever?"]);
    expect(rerankVariants("दस्त होने पर क्या दें")).toEqual(["दस्त होने पर क्या दें"]);
    expect(rerankVariants("hello there friend")).toEqual(["hello there friend"]);
  });
  it("each document keeps its best score over the variants (never a lower one)", async () => {
    const fake = async (q: string, docs: string[]) => docs.map((d, index) => ({ index, score: d.includes("दस्त") && q.includes("दस्त") ? 0.9 : q === "dast hone par kya dein" ? 0.1 : 0 }));
    const r = await rerankBest(fake, "dast hone par kya dein", ["दस्त होने पर ओआरएस दें", "unrelated"], null);
    expect(r.map((x) => x.score)).toEqual([0.9, 0.1]);
  });
});
