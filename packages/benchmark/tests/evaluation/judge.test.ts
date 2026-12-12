import { describe, expect, it } from "bun:test";
import {
  buildJudgeMessages,
  createPacedTransport,
  JudgeConfigError,
  JudgeParseError,
  parseJudgeResponse,
  resolveJudgeConfig,
  runJudgeBatch,
  summarizeFaithfulness,
  verifyJudgeClaims,
  type JudgeInput,
  type JudgeRunner,
} from "../../src/evaluation/judge";
import type { EvidencePassage } from "../../src/dataset/schema";

const EVIDENCE: EvidencePassage[] = [
  {
    evidence_id: "E1",
    text: "Amlodipine is a calcium channel blocker.",
    source_id: "SRC_TEST",
    source_name: "Test",
    section_code: "pharmacodynamics",
    chunk_id: null,
  },
];

const INPUT: JudgeInput = {
  arm: "rag-rerank",
  questionId: "Q-1",
  question: "What is amlodipine?",
  answer: "Amlodipine is a calcium channel blocker. It may cause oedema.",
  evidence: EVIDENCE,
};

describe("buildJudgeMessages", () => {
  it("renders the question, the evidence markers and the answer inside tags", () => {
    const messages = buildJudgeMessages(INPUT);
    expect(messages.user).toContain("[E1] source=SRC_TEST");
    expect(messages.user).toContain("<question>\nWhat is amlodipine?\n</question>");
    expect(messages.user).toContain("<answer>\nAmlodipine is a calcium channel blocker.");
    expect(messages.system).toContain("Never use outside medical knowledge");
    expect(messages.system).toContain("Paraphrase");
    expect(messages.system).toContain('"claims":[]');
    expect(messages.system).toContain('"supported":true');
  });
});

describe("parseJudgeResponse", () => {
  it("accepts plain JSON", () => {
    const parsed = parseJudgeResponse(
      '{"claims":[{"claim":"a","supported":true,"evidence_ids":["E1"]}]}',
    );
    expect(parsed.claims).toHaveLength(1);
    expect(parsed.claims[0]!.supported).toBe(true);
  });

  it("accepts a fenced JSON block", () => {
    const parsed = parseJudgeResponse(
      'Here is the result:\n```json\n{"claims":[{"claim":"a","supported":false}]}\n```',
    );
    expect(parsed.claims[0]!.evidence_ids).toEqual([]);
  });

  it("throws on invalid JSON instead of guessing", () => {
    expect(() => parseJudgeResponse("not json at all")).toThrow(JudgeParseError);
  });

  it("throws on a schema mismatch", () => {
    expect(() => parseJudgeResponse('{"claims":[{"claim":"a","supported":"yes"}]}')).toThrow(
      JudgeParseError,
    );
  });
});

describe("verifyJudgeClaims", () => {
  it("checks the quote and the evidence ids, never counting an unverifiable claim as supported", () => {
    const verified = verifyJudgeClaims(
      {
        claims: [
          {
            claim: "Amlodipine is a calcium channel blocker.",
            supported: true,
            evidence_ids: ["E1"],
          },
          { claim: "It may cause oedema.", supported: true, evidence_ids: ["E1"] },
          { claim: "It cures cancer.", supported: true, evidence_ids: ["E9"] },
          { claim: "This quote is not in the answer.", supported: true, evidence_ids: ["E1"] },
          { claim: "It may cause oedema.", supported: false, evidence_ids: [] },
        ],
      },
      INPUT,
    );
    expect(verified.map((claim) => claim.outcome)).toEqual([
      "supported",
      "supported",
      "unverifiable",
      "unverifiable",
      "unsupported",
    ]);
    expect(verified[0]!.quote_found).toBe(true);
    expect(verified[2]!.evidence_valid).toBe(false);
  });

  it("downgrades a supported claim that lists no evidence marker", () => {
    const verified = verifyJudgeClaims(
      {
        claims: [
          {
            claim: "Amlodipine is a calcium channel blocker.",
            supported: true,
            evidence_ids: [],
          },
        ],
      },
      INPUT,
    );
    expect(verified[0]!.outcome).toBe("unverifiable");
    expect(verified[0]!.evidence_valid).toBe(false);
  });
});

describe("summarizeFaithfulness", () => {
  it("keeps no-claim answers out of the rate and never scores them as faithful", () => {
    const summary = summarizeFaithfulness(
      [
        {
          claim: "a",
          supported: true,
          evidence_ids: ["E1"],
          quote_found: true,
          evidence_valid: true,
          outcome: "supported",
        },
        {
          claim: "b",
          supported: false,
          evidence_ids: [],
          quote_found: true,
          evidence_valid: true,
          outcome: "unsupported",
        },
        {
          claim: "c",
          supported: true,
          evidence_ids: ["E1"],
          quote_found: false,
          evidence_valid: true,
          outcome: "unverifiable",
        },
      ],
      3,
      1,
    );
    expect(summary.no_claim_answers).toBe(1);
    expect(summary.answers_with_claims).toBe(2);
    expect(summary.supported).toBe(1);
    expect(summary.unsupported).toBe(1);
    expect(summary.unverifiable).toBe(1);
    expect(summary.rate).toBe(0.5);
  });

  it("returns a null rate when every answer is a no-claim answer", () => {
    const summary = summarizeFaithfulness([], 2, 2);
    expect(summary.rate).toBeNull();
    expect(summary.no_claim_answers).toBe(2);
  });
});

describe("resolveJudgeConfig", () => {
  it("defaults to OpenRouter and the imposed model", () => {
    const config = resolveJudgeConfig({ OPENROUTER_API_KEY: "k" });
    expect(config.provider).toBe("openrouter");
    expect(config.model).toBe("openai/gpt-oss-120b");
    expect(config.baseUrl).toBe("https://openrouter.ai/api/v1");
  });

  it("honours JUDGE_PROVIDER=groq and the Groq key ring", () => {
    const config = resolveJudgeConfig({ JUDGE_PROVIDER: "groq", GROQ_API_KEYS: "k1,k2" });
    expect(config.provider).toBe("groq");
    expect(config.apiKey).toBe("k1");
  });

  it("fails closed without a credential", () => {
    expect(() => resolveJudgeConfig({})).toThrow(JudgeConfigError);
  });

  it("rejects a JUDGE_MODEL_ID that is not allowlisted for the provider", () => {
    expect(() =>
      resolveJudgeConfig({
        JUDGE_PROVIDER: "groq",
        JUDGE_MODEL_ID: "google/gemma-4-31b-it:free",
        GROQ_API_KEYS: "k1",
      }),
    ).toThrow(/not allowlisted for JUDGE_PROVIDER=groq/);
    expect(() =>
      resolveJudgeConfig({
        JUDGE_PROVIDER: "openrouter",
        JUDGE_MODEL_ID: "some/unapproved-model",
        OPENROUTER_API_KEY: "k",
      }),
    ).toThrow(/not allowlisted for JUDGE_PROVIDER=openrouter/);
  });

  it("accepts the pinned OpenRouter model as an explicit judge override", () => {
    const config = resolveJudgeConfig({
      JUDGE_PROVIDER: "openrouter",
      JUDGE_MODEL_ID: "google/gemma-4-31b-it:free",
      OPENROUTER_API_KEY: "k",
    });
    expect(config.model).toBe("google/gemma-4-31b-it:free");
  });
});

describe("createPacedTransport", () => {
  it("spaces request starts without touching the wall clock in tests", async () => {
    const waits: number[] = [];
    let calls = 0;
    const paced = createPacedTransport(
      {
        async complete() {
          calls += 1;
          return {
            content: "x",
            usage: {},
            finish_reason: "stop",
            request_id: null,
            latency_ms: 0,
          };
        },
      },
      {
        minIntervalMs: 1000,
        sleepFn: async (ms) => {
          waits.push(ms);
        },
      },
    );
    await paced.complete({ system: "s", user: "u" });
    await paced.complete({ system: "s", user: "u" });
    expect(calls).toBe(2);
    expect(waits).toHaveLength(1);
    expect(waits[0]!).toBeGreaterThan(0);
    expect(waits[0]!).toBeLessThanOrEqual(1000);
  });
});

describe("runJudgeBatch", () => {
  it("records a failed request instead of aborting the batch", async () => {
    const judge: JudgeRunner = {
      async judge(input) {
        if (input.questionId === "Q-2") throw new Error("boom");
        return {
          arm: input.arm,
          question_id: input.questionId,
          status: "scored",
          cache_key: "k",
          cached: false,
          provider: "p",
          model: "m",
          prompt_version: "v",
          no_claim: true,
          claims: [],
          usage: {},
          finish_reason: "stop",
        };
      },
      stats: () => ({ hits: 0, misses: 0 }),
    };
    const outcomes = await runJudgeBatch([INPUT, { ...INPUT, questionId: "Q-2" }], judge, {
      concurrency: 1,
    });
    expect(outcomes.map((outcome) => outcome.status)).toEqual(["scored", "failed"]);
    expect(outcomes[1]!.error).toContain("boom");
  });
});
