import { describe, expect, it } from "bun:test";
import { contentTokens, scriptOf, splitClaims, splitSentences } from "../../src/evaluation/claims";

const split = (answer: string) => splitClaims(answer);

describe("splitClaims", () => {
  it("splits sentences, keeps citations attached to their claim and canonicalizes markers", () => {
    const claims = split(
      "Amlodipine is a calcium channel blocker [E1]. It treats hypertension 【E2】.\n- Second bullet [E3]",
    );
    expect(claims).toHaveLength(3);
    expect(claims[0]!.citations).toEqual(["E1"]);
    expect(claims[1]!.citations).toEqual(["E2"]);
    expect(claims[1]!.text).toContain("[E2]");
    expect(claims[2]!.citations).toEqual(["E3"]);
    expect(claims[2]!.text).toBe("Second bullet [E3]");
  });

  it("does not split decimals or common abbreviations", () => {
    const sentences = splitSentences(
      "La dose est de 2.5 mg env. chez l'adulte. Elle ne doit pas dépasser 4 g.",
    );
    expect(sentences).toHaveLength(2);
    expect(sentences[0]).toContain("2.5 mg env.");
  });

  it("treats a semicolon as a claim boundary", () => {
    expect(splitSentences("Premier point ; second point.")).toEqual([
      "Premier point ;",
      "second point.",
    ]);
  });
});

describe("contentTokens", () => {
  it("drops stopwords, pure digits and short tokens", () => {
    expect(contentTokens("The dose is 2 mg for the patient")).toEqual(["dose", "patient"]);
  });
});

describe("scriptOf", () => {
  it("classifies Latin and Arabic claims", () => {
    expect(scriptOf("amlodipine calcium")).toBe("latin");
    expect(scriptOf("الأملوديبين")).toBe("arabic");
    expect(scriptOf("2 [E1]")).toBe("latin");
    expect(scriptOf("2 3")).toBe("other");
  });
});
