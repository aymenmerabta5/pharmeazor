import { describe, expect, it } from "bun:test";

import {
  decideGuardAction,
  evaluateGrounding,
  isExplicitAbstention,
  questionNumbersFrom,
  type GroundingDecision,
} from "../agent/lib/grounding-decision.ts";

const CHUNK = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
const OTHER_CHUNK = "MED002__SRC_ANPP_RCP__DOC002__smpc#posologie-0#0";
const INVENTED = "MED001__SRC_ANPP_RCP__DOC099__smpc#dosage-0#0";

const COMPLETE = [
  "**(a) Short answer.** 270 mg.",
  "**(b) Explanation.** For an 18 kg child.",
  `**(c) Sources.** [${CHUNK}] ANPP SmPC.`,
  "**(d) Confidence and limits.** High.",
].join("\n");

const ABSTENTION = "Je ne trouve pas cette information dans le corpus.";

function base(overrides: Partial<Parameters<typeof evaluateGrounding>[0]> = {}) {
  return {
    answer: COMPLETE,
    retrievedChunkIds: [CHUNK],
    passageNumbers: [{ chunkId: CHUNK, numbers: ["270", "18"] }],
    evidenceNumbers: [],
    questionNumbers: [],
    sawCorpusSearch: true,
    sawEvidenceTool: true,
    correctiveTurn: false,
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

  it("accepts an answer with no citations when it abstains", () => {
    const decision = evaluateGrounding(base({ answer: ABSTENTION }));

    expect(decision.citation.valid).toBe(true);
    expect(decision.abstention).toBe(true);
    expect(decision.missingCitation).toBe(false);
  });

  it("passes a formatted abstention and still corrects a bare one", () => {
    const formattedAbstention = [
      "**(a) Short answer.** The corpus does not contain this information.",
      "**(b) Explanation.** I searched the paracetamol SmPC passages.",
      "**(c) Sources.** No passage was cited.",
      "**(d) Confidence and limits.** Low confidence; the corpus does not answer.",
    ].join("\n");

    const formatted = evaluateGrounding(base({ answer: formattedAbstention }));
    expect(formatted.abstention).toBe(true);
    expect(formatted.missingCitation).toBe(false);
    expect(formatted.missingParts).toEqual([]);
    expect(formatted.ok).toBe(true);

    // The citation rule exempts an abstention; the imposed format does not.
    const bare = evaluateGrounding(base({ answer: ABSTENTION }));
    expect(bare.abstention).toBe(true);
    expect(bare.missingCitation).toBe(false);
    expect(bare.missingParts).toEqual(["a", "b", "c", "d"]);
    expect(bare.ok).toBe(false);
  });

  it("requires a citation when passages were retrieved and the answer does not abstain", () => {
    const decision = evaluateGrounding(base({ answer: "**(a) Short answer.** 270 mg." }));

    expect(decision.abstention).toBe(false);
    expect(decision.missingCitation).toBe(true);
    expect(decision.ok).toBe(false);
  });

  it("does not require a citation when nothing was retrieved", () => {
    const decision = evaluateGrounding(
      base({ answer: "**(a) Short answer.** 270 mg.", retrievedChunkIds: [], passageNumbers: [] }),
    );

    expect(decision.missingCitation).toBe(false);
  });

  it("checks a number against the passages the answer cites, not all retrieved ones", () => {
    const decision = evaluateGrounding(
      base({
        answer: `**(a) Short answer.** 500 mg. [${CHUNK}]`,
        retrievedChunkIds: [CHUNK, OTHER_CHUNK],
        passageNumbers: [
          { chunkId: CHUNK, numbers: ["270"] },
          { chunkId: OTHER_CHUNK, numbers: ["500"] },
        ],
      }),
    );

    // 500 exists in the turn, but only in the passage the answer did not cite.
    expect(decision.unsupportedNumbers).toEqual(["500"]);
    expect(decision.unionOnlyNumbers).toEqual(["500"]);
    expect(decision.ok).toBe(false);
  });

  it("accepts the same number once the answer cites the passage that states it", () => {
    const decision = evaluateGrounding(
      base({
        answer: `**(a) Short answer.** 500 mg. [${OTHER_CHUNK}]`,
        retrievedChunkIds: [CHUNK, OTHER_CHUNK],
        passageNumbers: [
          { chunkId: CHUNK, numbers: ["270"] },
          { chunkId: OTHER_CHUNK, numbers: ["500"] },
        ],
      }),
    );

    expect(decision.unsupportedNumbers).toEqual([]);
    expect(decision.unionOnlyNumbers).toEqual([]);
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

  it("grounds a number a deterministic evidence tool produced", () => {
    const decision = evaluateGrounding(
      base({
        answer: `**(a) Short answer.** 300 mg. [${CHUNK}]`,
        passageNumbers: [{ chunkId: CHUNK, numbers: ["15"] }],
        evidenceNumbers: ["300"],
      }),
    );

    expect(decision.unsupportedNumbers).toEqual([]);
  });

  it("does not ground a citation stamp the answer did not cite", () => {
    const decision = evaluateGrounding(
      base({
        answer: "**(a) Short answer.** Collected 2024-05-01.",
        passageNumbers: [{ chunkId: CHUNK, numbers: ["2024", "05", "01"] }],
      }),
    );

    expect(decision.unsupportedNumbers).toEqual(["2024"]);
  });

  it("grounds a citation stamp when the answer cites that passage", () => {
    const decision = evaluateGrounding(
      base({
        answer: `**(a) Short answer.** Collected 2024-05-01. [${CHUNK}]`,
        passageNumbers: [{ chunkId: CHUNK, numbers: ["2024", "05", "01"] }],
      }),
    );

    expect(decision.unsupportedNumbers).toEqual([]);
  });

  it("runs the numeric rule even when nothing was retrieved", () => {
    const decision = evaluateGrounding(
      base({
        answer: "**(a) Short answer.** 500 mg.",
        sawCorpusSearch: false,
        retrievedChunkIds: [],
        passageNumbers: [],
      }),
    );

    expect(decision.unsupportedNumbers).toEqual(["500"]);
    expect(decision.ok).toBe(false);
  });

  it("blocks a no-search invented dose on the corrective turn", () => {
    const decision = evaluateGrounding(
      base({
        answer: "**(a) Short answer.** 500 mg.",
        sawCorpusSearch: false,
        retrievedChunkIds: [],
        passageNumbers: [],
        correctiveTurn: true,
      }),
    );

    expect(decision.unsupportedNumbers).toEqual(["500"]);
    expect(decision.blocked).toBe(true);
  });

  it("grounds a no-search number the question or a tool already stated", () => {
    expect(
      evaluateGrounding(
        base({
          answer: "**(a) Short answer.** 12 mg.",
          sawCorpusSearch: false,
          retrievedChunkIds: [],
          passageNumbers: [],
          questionNumbers: ["12"],
        }),
      ).unsupportedNumbers,
    ).toEqual([]);
    expect(
      evaluateGrounding(
        base({
          answer: "**(a) Short answer.** 300 mg.",
          sawCorpusSearch: false,
          retrievedChunkIds: [],
          passageNumbers: [],
          evidenceNumbers: ["300|mg"],
        }),
      ).unsupportedNumbers,
    ).toEqual([]);
  });

  it("fails a unit the cited passage does not state, even at the same value", () => {
    const decision = evaluateGrounding(
      base({
        answer: `**(a) Short answer.** 500 mg. [${CHUNK}]`,
        passageNumbers: [{ chunkId: CHUNK, numbers: ["500", "500|ml"] }],
      }),
    );

    expect(decision.unsupportedNumbers).toEqual(["500"]);
    expect(
      evaluateGrounding(
        base({
          answer: `**(a) Short answer.** 500 mg. [${CHUNK}]`,
          passageNumbers: [{ chunkId: CHUNK, numbers: ["500", "500|mg"] }],
        }),
      ).unsupportedNumbers,
    ).toEqual([]);
  });

  it("flags a cited chunk whose stamp was not reproduced verbatim", () => {
    const stamp = "ANPP SmPC · published 2021-11-29 · extracted 2026-11-21";
    const withoutStamp = evaluateGrounding(
      base({
        passageNumbers: [{ chunkId: CHUNK, numbers: ["270", "18"], citationStamps: [stamp] }],
      }),
    );
    expect(withoutStamp.missingStamps).toEqual([CHUNK]);
    expect(withoutStamp.ok).toBe(false);

    const withStamp = evaluateGrounding(
      base({
        answer: COMPLETE.replace("ANPP SmPC.", `ANPP SmPC. ${stamp}`),
        passageNumbers: [
          {
            chunkId: CHUNK,
            numbers: ["270", "18", "2021", "11", "29", "2026", "21"],
            citationStamp: stamp,
          },
        ],
      }),
    );
    expect(withStamp.missingStamps).toEqual([]);
    expect(withStamp.ok).toBe(true);
  });

  it("treats a published-unknown stamp as literal required text", () => {
    const stamp = "ANPP SmPC · published unknown · extracted 2026-11-21";
    const missing = evaluateGrounding(
      base({
        passageNumbers: [{ chunkId: CHUNK, numbers: ["270", "18"], citationStamps: [stamp] }],
      }),
    );
    expect(missing.missingStamps).toEqual([CHUNK]);

    const present = evaluateGrounding(
      base({
        answer: COMPLETE.replace("ANPP SmPC.", `ANPP SmPC. ${stamp}`),
        passageNumbers: [
          { chunkId: CHUNK, numbers: ["270", "18", "2026", "21"], citationStamp: stamp },
        ],
      }),
    );
    expect(present.missingStamps).toEqual([]);
  });

  it("requires the four imposed parts only after an evidence tool ran", () => {
    const partial = "**(a) Short answer.** 270 mg.\n**(b) Explanation.** Child.";
    expect(evaluateGrounding(base({ answer: partial })).missingParts).toEqual(["c", "d"]);
    expect(
      evaluateGrounding(base({ answer: partial, sawEvidenceTool: false })).missingParts,
    ).toEqual([]);
  });

  it("blocks a corrective turn that still fails on citation or numbers", () => {
    const stillUngrounded = evaluateGrounding(
      base({
        answer: `**(a) Short answer.** 500 mg [${INVENTED}].`,
        correctiveTurn: true,
      }),
    );
    expect(stillUngrounded.blocked).toBe(true);

    const stillMissingCitation = evaluateGrounding(
      base({ answer: "**(a) Short answer.** 270 mg.", correctiveTurn: true }),
    );
    expect(stillMissingCitation.blocked).toBe(true);

    const stillMissingStamp = evaluateGrounding(
      base({
        correctiveTurn: true,
        passageNumbers: [
          {
            chunkId: CHUNK,
            numbers: ["270", "18"],
            citationStamps: ["ANPP SmPC · published 2021-11-29 · extracted 2026-11-21"],
          },
        ],
      }),
    );
    expect(stillMissingStamp.blocked).toBe(true);

    // The first failing turn is corrected, not blocked.
    expect(evaluateGrounding(base({ answer: "**(a) Short answer.** 270 mg." })).blocked).toBe(
      false,
    );
  });

  it("does not block a corrective turn that only misses a format part", () => {
    const decision = evaluateGrounding(
      base({ answer: "**(a) Short answer.** 270 mg.", correctiveTurn: true }),
    );

    // No citation is a citation failure, so this one blocks. A cited but
    // partially formatted answer is the non-blocking case.
    expect(decision.missingCitation).toBe(true);
    const formatted = evaluateGrounding(
      base({
        answer: `**(a) Short answer.** 270 mg. [${CHUNK}]`,
        correctiveTurn: true,
      }),
    );
    expect(formatted.missingParts).toEqual(["b", "c", "d"]);
    expect(formatted.blocked).toBe(false);
  });
});

describe("guard action", () => {
  const decide = (decision: GroundingDecision, correctiveTurn = false, sawCorpusSearch = true) =>
    decideGuardAction({
      decision,
      correctiveTurn,
      sawCorpusSearch,
    });

  it("leaves a passing answer alone", () => {
    expect(decide(evaluateGrounding(base())).kind).toBe("none");
  });

  it("continues once on the first failure, with the repair in the message", () => {
    const unknown = decide(
      evaluateGrounding(base({ answer: `**(a) Short answer.** 270 mg [${INVENTED}].` })),
    );
    expect(unknown.kind).toBe("continue");
    if (unknown.kind !== "continue") throw new Error("unreachable");
    expect(unknown.message).toContain(INVENTED);
    expect(unknown.message).toContain("Cite only chunk ids");

    const noSearch = decide(
      evaluateGrounding(
        base({
          answer: `**(a) Short answer.** 270 mg [${INVENTED}].`,
          sawCorpusSearch: false,
          retrievedChunkIds: [],
          passageNumbers: [],
        }),
      ),
      false,
      false,
    );
    if (noSearch.kind !== "continue") throw new Error("unreachable");
    expect(noSearch.message).toContain("No passage was retrieved");

    const missingCitation = decide(
      evaluateGrounding(base({ answer: "**(a) Short answer.** 270 mg." })),
    );
    if (missingCitation.kind !== "continue") throw new Error("unreachable");
    expect(missingCitation.message).toContain("Cite at least one chunk id");

    const number = decide(evaluateGrounding(base({ answer: "**(a) Short answer.** 500 mg." })));
    if (number.kind !== "continue") throw new Error("unreachable");
    expect(number.message).toContain("passages you cite");

    const stamp = "ANPP SmPC · published unknown · extracted 2026-11-21";
    const missingStamp = decide(
      evaluateGrounding(
        base({
          passageNumbers: [{ chunkId: CHUNK, numbers: ["270", "18"], citationStamps: [stamp] }],
        }),
      ),
    );
    if (missingStamp.kind !== "continue") throw new Error("unreachable");
    expect(missingStamp.message).toContain("citationStamp");
    expect(missingStamp.message).toContain("published unknown");
  });

  it("blocks a corrective turn that still fails, and never continues it", () => {
    const decision = evaluateGrounding(
      base({ answer: `**(a) Short answer.** 500 mg [${INVENTED}].`, correctiveTurn: true }),
    );
    const action = decide(decision, true);

    expect(action.kind).toBe("block");
    if (action.kind !== "block") throw new Error("unreachable");
    expect(action.counts).toEqual({
      unknownCitations: 1,
      unsupportedNumbers: 1,
      missingCitation: false,
      missingStamps: 0,
      missingParts: 3,
    });
  });

  it("only reports a corrective turn whose remaining failure is the answer format", () => {
    const decision = evaluateGrounding(
      base({ answer: `**(a) Short answer.** 270 mg. [${CHUNK}]`, correctiveTurn: true }),
    );
    const action = decide(decision, true);

    expect(decision.blocked).toBe(false);
    expect(action.kind).toBe("report");
    if (action.kind !== "report") throw new Error("unreachable");
    expect(action.counts.missingParts).toBe(3);
  });

  it("never continues a corrective turn, whatever it still fails on", () => {
    const answers = [
      "**(a) Short answer.** 270 mg.",
      "**(a) Short answer.** 500 mg.",
      `**(a) Short answer.** 270 mg [${INVENTED}].`,
      `**(a) Short answer.** 270 mg. [${CHUNK}]`,
    ];
    for (const answer of answers) {
      const action = decide(evaluateGrounding(base({ answer, correctiveTurn: true })), true);
      expect(action.kind === "none" || action.kind === "block" || action.kind === "report").toBe(
        true,
      );
    }
  });
});

describe("question numbers", () => {
  it("reads the user's deliveries and ignores the guard's corrective text", () => {
    const numbers = questionNumbersFrom([
      { source: { channel: "web" }, parts: [{ kind: "text", text: "Quelle dose pour 12 kg ?" }] },
      {
        source: { hook: "citation-guard" },
        // The corrective message quotes the offending number back; it must not
        // become grounded by being repeated.
        parts: [{ kind: "text", text: "Your answer has numbers no passage states: 500" }],
      },
    ]);

    // Dual entries: the plain value and its `value|dimension` key.
    expect(numbers).toEqual(["12", "12|kg"]);
  });

  it("treats a delivery without a source as the user's own", () => {
    expect(questionNumbersFrom([{ parts: [{ kind: "text", text: "Et pour 18 kg ?" }] }])).toEqual([
      "18",
      "18|kg",
    ]);
  });
});

describe("explicit abstention detection", () => {
  it("recognizes the refusal shapes of the three corpus languages", () => {
    expect(isExplicitAbstention("Je ne trouve pas cette information.")).toBe(true);
    expect(isExplicitAbstention("Le corpus ne contient pas cette information.")).toBe(true);
    expect(isExplicitAbstention("I cannot find this in the corpus.")).toBe(true);
    expect(isExplicitAbstention("No information is available in the corpus.")).toBe(true);
    expect(isExplicitAbstention("لا يحتوي الملف على هذه المعلومات.")).toBe(true);
    expect(isExplicitAbstention("لم أجد هذه المعلومة.")).toBe(true);
  });

  it("does not treat a hedge that states a new number as an abstention", () => {
    expect(
      isExplicitAbstention("Je ne trouve pas cette information, mais 500 mg est la dose."),
    ).toBe(false);
  });

  it("does not treat a cited answer as an abstention", () => {
    expect(isExplicitAbstention(`Je ne trouve pas cette information. [${CHUNK}]`)).toBe(false);
  });

  it("allows a number the question already stated", () => {
    expect(isExplicitAbstention("Je ne trouve pas 12 mg dans le corpus.", ["12"])).toBe(true);
    expect(isExplicitAbstention("Je ne trouve pas 12 mg dans le corpus.")).toBe(false);
  });
});
