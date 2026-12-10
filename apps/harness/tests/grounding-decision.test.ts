import { describe, expect, it } from "bun:test";

import { evaluateGrounding } from "../agent/hooks/grounding-decision.ts";

const CHUNK = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
const INVENTED = "MED001__SRC_ANPP_RCP__DOC099__smpc#dosage-0#0";

const COMPLETE = [
  "**(a) Short answer.** 270 mg.",
  "**(b) Explanation.** For an 18 kg child.",
  "**(c) Sources.** [chunk] ANPP SmPC.",
  "**(d) Confidence and limits.** High.",
].join("\n");

function base(overrides: Partial<Parameters<typeof evaluateGrounding>[0]> = {}) {
  return {
    answer: COMPLETE,
    retrievedChunkIds: [CHUNK],
    retrievedNumbers: ["270", "18"],
    questionNumbers: [],
    sawCorpusSearch: true,
    sawEvidenceTool: true,
    ...overrides,
  };
}

describe("citation guard decision", () => {
  it("accepts a complete, grounded answer", () => {
    expect(evaluateGrounding(base()).ok).toBe(true);
  });

  it("flags a citation the search never returned", () => {
    const decision = evaluateGrounding(
      base({ answer: `**(a) Short answer.** 270 mg [${INVENTED}].` }),
    );

    expect(decision.ok).toBe(false);
    expect(decision.citation.unknown).toEqual([INVENTED]);
  });

  it("accepts an answer with no citations", () => {
    expect(
      evaluateGrounding(base({ answer: "Je ne trouve pas cette information." })).citation.valid,
    ).toBe(true);
  });

  it("flags a clinical number no retrieved passage states", () => {
    const decision = evaluateGrounding(base({ answer: "**(a) Short answer.** 500 mg." }));

    expect(decision.unsupportedNumbers).toEqual(["500"]);
    expect(decision.ok).toBe(false);
  });

  it("grounds a number the user's question stated", () => {
    const decision = evaluateGrounding(
      base({ answer: "**(a) Short answer.** 12 mg.", questionNumbers: ["12"] }),
    );

    expect(decision.unsupportedNumbers).toEqual([]);
  });

  it("does not run the numeric rule when nothing was retrieved", () => {
    const decision = evaluateGrounding(
      base({ answer: "**(a) Short answer.** 500 mg.", sawCorpusSearch: false }),
    );

    expect(decision.unsupportedNumbers).toEqual([]);
  });

  it("requires the four imposed parts only after an evidence tool ran", () => {
    const partial = "**(a) Short answer.** 270 mg.\n**(b) Explanation.** Child.";
    expect(evaluateGrounding(base({ answer: partial })).missingParts).toEqual(["c", "d"]);
    expect(
      evaluateGrounding(base({ answer: partial, sawEvidenceTool: false })).missingParts,
    ).toEqual([]);
  });
});
