import { describe, expect, it } from "bun:test";

import citationGuard from "../agent/hooks/citation-guard.ts";
import {
  composeReplyText,
  evaluateGrounding,
  startsFromUser,
  type GroundingInput,
  type ReplyPartLike,
} from "../agent/lib/grounding-decision.ts";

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
    passageNumbers: [{ chunkId: CHUNK, numbers: ["270", "18"] }],
    evidenceNumbers: [],
    questionNumbers: [],
    sawCorpusSearch: true,
    sawEvidenceTool: true,
    correctiveTurn: false,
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
  readonly missingCitation?: boolean;
  readonly missingStamps?: readonly string[];
  readonly blocked?: boolean;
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
      passageNumbers: [],
    }),
    ok: false,
    unknown: [INVENTED],
  },
  {
    name: "a number no retrieved passage states fails",
    input: input({ answer: "**(a) Short answer.** 500 mg." }),
    ok: false,
    unsupported: ["500"],
    missingCitation: true,
  },
  {
    name: "a number the user's question stated is grounded",
    input: input({ answer: "**(a) Short answer.** 12 mg.", questionNumbers: ["12"] }),
    ok: false,
    unsupported: [],
    missing: ["b", "c", "d"],
    missingCitation: true,
  },
  {
    name: "digits inside a cited chunk id are not numeric claims",
    input: input({
      answer: "**(a) Short answer.** Voir [MED001__SRC_ANPP_RCP__DOC001__smpc#dosage-0#0].",
      passageNumbers: [],
    }),
    ok: false,
    unsupported: [],
    missing: ["b", "c", "d"],
  },
  {
    name: "a citation stamp date is grounded evidence once the passage is cited",
    input: input({
      answer: `**(a) Short answer.** Collected 2024-05-01. [${CHUNK}]`,
      passageNumbers: [{ chunkId: CHUNK, numbers: ["2024", "05", "01"] }],
    }),
    ok: false,
    unsupported: [],
    missing: ["b", "c", "d"],
  },
  {
    name: "the numeric rule runs even when no corpus search ran",
    input: input({
      answer: "**(a) Short answer.** 500 mg.",
      sawCorpusSearch: false,
      retrievedChunkIds: [],
      passageNumbers: [],
    }),
    ok: false,
    unsupported: ["500"],
    missing: ["b", "c", "d"],
  },
  {
    name: "a no-search invented dose is blocked on the corrective turn",
    input: input({
      answer: "**(a) Short answer.** 500 mg.",
      sawCorpusSearch: false,
      retrievedChunkIds: [],
      passageNumbers: [],
      correctiveTurn: true,
    }),
    ok: false,
    unsupported: ["500"],
    blocked: true,
  },
  {
    name: "a precautions citation is grounded without a separate corpus search",
    input: input({
      sawCorpusSearch: false,
      passageNumbers: [{ chunkId: CHUNK, numbers: ["270", "270|mg", "18", "18|kg"] }],
    }),
    ok: true,
    unknown: [],
    unsupported: [],
    missing: [],
  },
  {
    name: "a unit the cited passage does not state fails at the same value",
    input: input({
      answer: `**(a) Short answer.** 500 mg. [${CHUNK}]`,
      passageNumbers: [{ chunkId: CHUNK, numbers: ["500", "500|ml"] }],
    }),
    ok: false,
    unsupported: ["500"],
  },
  {
    name: "a cited chunk without its stamp reproduced verbatim fails",
    input: input({
      passageNumbers: [
        {
          chunkId: CHUNK,
          numbers: ["270", "18"],
          citationStamps: ["ANPP SmPC · published 2021-11-29 · extracted 2026-11-21"],
        },
      ],
    }),
    ok: false,
    missingStamps: [CHUNK],
  },
  {
    name: "a missing imposed part after an evidence tool fails",
    input: input({ answer: PARTIAL }),
    ok: false,
    missing: ["c", "d"],
    missingCitation: true,
  },
  {
    name: "an evidence tool other than the corpus search still imposes the format",
    input: input({
      answer: "**(a) Short answer.** 270 mg.",
      sawCorpusSearch: false,
      retrievedChunkIds: [],
      passageNumbers: [],
    }),
    ok: false,
    unsupported: ["270"],
    missing: ["b", "c", "d"],
  },
  {
    name: "without an evidence tool the format is not imposed",
    input: input({
      answer: "**(a) Short answer.** Oui.\n**(b) Explanation.** Child.",
      sawCorpusSearch: false,
      sawEvidenceTool: false,
      retrievedChunkIds: [],
      passageNumbers: [],
    }),
    ok: true,
    unsupported: [],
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
  {
    name: "a number stated only by an uncited passage is rejected",
    input: input({
      answer: `**(a) Short answer.** 500 mg. [${CHUNK}]`,
      retrievedChunkIds: [CHUNK, OTHER_CHUNK],
      passageNumbers: [
        { chunkId: CHUNK, numbers: ["270"] },
        { chunkId: OTHER_CHUNK, numbers: ["500"] },
      ],
    }),
    ok: false,
    unsupported: ["500"],
    missing: ["b", "c", "d"],
  },
  {
    name: "an abstention after a search needs no citation",
    input: input({ answer: "Le corpus ne contient pas cette information." }),
    ok: false,
    missing: ["a", "b", "c", "d"],
    missingCitation: false,
  },
  {
    name: "a corrective turn that still fails is blocked",
    input: input({
      answer: `**(a) Short answer.** 500 mg [${INVENTED}].`,
      correctiveTurn: true,
    }),
    ok: false,
    unknown: [INVENTED],
    unsupported: ["500"],
    blocked: true,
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
      if (testCase.missingCitation !== undefined) {
        expect(decision.missingCitation).toBe(testCase.missingCitation);
      }
      if (testCase.missingStamps) {
        expect(decision.missingStamps).toEqual(testCase.missingStamps);
      }
      if (testCase.blocked !== undefined) expect(decision.blocked).toBe(testCase.blocked);
    });
  }
});

describe("citation guard reply composition", () => {
  const replyPart = (value: string): ReplyPartLike => ({
    partId: "wrun_1:0.1",
    kind: "text",
    value,
  });

  it("resolves the reply part ids instead of validating the ids themselves", () => {
    const answer = composeReplyText(["wrun_1:0.1"], () => replyPart(COMPLETE), []);
    expect(answer).toBe(COMPLETE);
    expect(evaluateGrounding(input({ answer })).ok).toBe(true);
  });

  it("would reject the raw part ids, which is why they are resolved", () => {
    // The defect this covers: `turn.settled.reply` is `string[]` of part ids,
    // not text. Joining it produced one id per line, so every answer failed.
    const decision = evaluateGrounding(input({ answer: "wrun_1:0.1" }));
    expect(decision.ok).toBe(false);
    expect(decision.missingParts).toEqual(["a", "b", "c", "d"]);
  });

  it("falls back to the turn's reply parts when an id is gone", () => {
    const answer = composeReplyText(undefined, () => undefined, [replyPart(COMPLETE)]);
    expect(answer).toBe(COMPLETE);
  });

  it("keeps text parts in order and ignores reasoning and non-text values", () => {
    const parts: ReplyPartLike[] = [
      { partId: "run.0", kind: "text", value: "**(a) Short answer.** 270 mg." },
      { partId: "run.1", kind: "reasoning", value: "thinking" },
      { partId: "run.2", kind: "text", value: "**(b) Explanation.** Child." },
      { partId: "run.3", kind: "result", value: { ok: true } },
    ];
    const answer = composeReplyText(
      parts.map((part) => part.partId),
      (partId) => parts.find((part) => part.partId === partId),
      [],
    );
    expect(answer).toBe("**(a) Short answer.** 270 mg.\n**(b) Explanation.** Child.");
  });
});

describe("citation guard evidence retention", () => {
  const sources = new Map([
    ["user_delivery", { channel: "web" }],
    ["hook_delivery", { hook: "citation-guard" }],
    ["control_delivery", { control: "reset" }],
  ]);

  it("starts clean on a new user message", () => {
    expect(startsFromUser({ deliveryId: "user_delivery" }, (id) => sources.get(id))).toBe(true);
  });

  it("keeps the candidate set across a hook continuation", () => {
    expect(startsFromUser({ deliveryId: "hook_delivery" }, (id) => sources.get(id))).toBe(false);
    expect(startsFromUser({ hook: "citation-guard" }, () => undefined)).toBe(false);
  });

  it("keeps the candidate set across a control delivery", () => {
    expect(startsFromUser({ deliveryId: "control_delivery" }, (id) => sources.get(id))).toBe(false);
  });

  it("treats a turn without a cause or a recorded source as a user turn", () => {
    expect(startsFromUser(undefined, () => undefined)).toBe(true);
    expect(startsFromUser({ deliveryId: "unknown" }, () => undefined)).toBe(true);
  });
});
