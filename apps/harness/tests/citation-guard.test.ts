import { describe, expect, it } from "bun:test";

import citationGuard from "../agent/hooks/citation-guard.ts";
import { evaluateGrounding, type GroundingInput } from "../agent/lib/grounding-decision.ts";

/**
 * The citation guard hook has no public Eve test harness: `defineState` needs an
 * active Eve context, and eve@1.0.1 exports no fake SessionView or hook context
 * factory. These tests cover the decisions the hook delegates to
 * `evaluateGrounding`; the hook's own state machine (evidence accumulation,
 * corrective-turn detection, continuation queuing) is only exercised inside a
 * running agent.
 */

const CHUNK = "MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0";
const OTHER_CHUNK = "MED002__SRC_ANPP_RCP__DOC002__smpc#posologie-0#0";
const INVENTED = "MED001__SRC_ANPP_RCP__DOC099__smpc#dosage-0#0";

const COMPLETE = [
  "**(a) Short answer.** 270 mg.",
  "**(b) Explanation.** For an 18 kg child.",
  "**(c) Sources.** [MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0] ANPP SmPC.",
  "**(d) Confidence and limits.** High.",
].join("\n");

const PARTIAL = "**(a) Short answer.** 270 mg.\n**(b) Explanation.** Child.";

function input(overrides: Partial<GroundingInput> = {}): GroundingInput {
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

interface DecisionCase {
  readonly name: string;
  readonly input: GroundingInput;
  readonly ok: boolean;
  readonly unknown?: readonly string[];
  readonly unsupported?: readonly string[];
  readonly missing?: readonly ("a" | "b" | "c" | "d")[];
}

const DECISION_CASES: readonly DecisionCase[] = [
  {
    name: "a complete grounded answer passes, so nothing is queued",
    input: input(),
    ok: true,
    unknown: [],
    unsupported: [],
    missing: [],
  },
  {
    name: "a citation the corpus search never returned fails",
    input: input({ answer: `**(a) Short answer.** 270 mg [${INVENTED}].` }),
    ok: false,
    unknown: [INVENTED],
  },
  {
    name: "a corpus-shaped citation without any search fails too",
    input: input({
      answer: `**(a) Short answer.** 270 mg [${INVENTED}].`,
      sawCorpusSearch: false,
      retrievedChunkIds: [],
      retrievedNumbers: [],
    }),
    ok: false,
    unknown: [INVENTED],
  },
  {
    name: "a number no retrieved passage states fails",
    input: input({ answer: "**(a) Short answer.** 500 mg." }),
    ok: false,
    unsupported: ["500"],
  },
  {
    name: "a number the user's question stated is grounded",
    input: input({ answer: "**(a) Short answer.** 12 mg.", questionNumbers: ["12"] }),
    ok: false,
    unsupported: [],
    missing: ["b", "c", "d"],
  },
  {
    name: "digits inside a cited chunk id are not numeric claims",
    input: input({
      answer: "**(a) Short answer.** Voir [MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0].",
      retrievedNumbers: [],
    }),
    ok: false,
    unsupported: [],
    missing: ["b", "c", "d"],
  },
  {
    name: "a citation stamp date is grounded evidence",
    input: input({
      answer: "**(a) Short answer.** Collected 2024-05-01.",
      retrievedNumbers: ["2024", "05", "01"],
    }),
    ok: false,
    missing: ["b", "c", "d"],
  },
  {
    name: "the numeric rule stays off when no corpus search ran",
    input: input({ answer: "**(a) Short answer.** 500 mg.", sawCorpusSearch: false }),
    ok: false,
    unsupported: [],
    missing: ["b", "c", "d"],
  },
  {
    name: "a missing imposed part after an evidence tool fails",
    input: input({ answer: PARTIAL }),
    ok: false,
    missing: ["c", "d"],
  },
  {
    name: "an evidence tool other than the corpus search still imposes the format",
    input: input({
      answer: "**(a) Short answer.** 270 mg.",
      sawCorpusSearch: false,
      retrievedChunkIds: [],
      retrievedNumbers: [],
    }),
    ok: false,
    unsupported: [],
    missing: ["b", "c", "d"],
  },
  {
    name: "without an evidence tool the format is not imposed",
    input: input({ answer: PARTIAL, sawEvidenceTool: false }),
    ok: true,
    missing: [],
  },
  {
    name: "combined failures are all reported in one decision",
    input: input({
      answer: `**(a) Short answer.** 999 mg [${INVENTED}].`,
      retrievedChunkIds: [CHUNK, OTHER_CHUNK],
    }),
    ok: false,
    unknown: [INVENTED],
    unsupported: ["999"],
    missing: ["b", "c", "d"],
  },
];

describe("citation guard hook wiring", () => {
  it("subscribes only to the events it reads", () => {
    expect(Object.keys(citationGuard.events).sort()).toEqual([
      "call.settled",
      "turn.settled",
      "turn.started",
    ]);
    for (const handler of Object.values(citationGuard.events)) {
      expect(typeof handler).toBe("function");
    }
  });
});

describe("citation guard grounding decisions", () => {
  for (const testCase of DECISION_CASES) {
    it(testCase.name, () => {
      const decision = evaluateGrounding(testCase.input);
      expect(decision.ok).toBe(testCase.ok);
      if (testCase.unknown) expect(decision.citation.unknown).toEqual(testCase.unknown);
      if (testCase.unsupported) {
        expect(decision.unsupportedNumbers).toEqual(testCase.unsupported);
      }
      if (testCase.missing) expect(decision.missingParts).toEqual(testCase.missing);
    });
  }
});
