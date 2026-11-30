import { describe, expect, it } from "bun:test";
import {
  EVIDENCE_GOLD_SCHEMA_VERSION,
  indexEvidenceGold,
  type EvidenceGoldRow,
} from "../../src/retrieval/evidence";
import {
  classifyEvidenceFates,
  summarizeFates,
  summarizeFatesByLanguage,
} from "../../src/retrieval/fate";
import type { RetrievalTraceRow, TraceArmList } from "../../src/retrieval/types";

/** Chunk ids are globally unique in a gold file, so each question gets its own. */
function chunkId(question: string, suffix: string): string {
  return `${question}__SRC#${suffix}-0#0`;
}

function goldRow(questionId: string, clusters: { key: string; ids: string[] }[]): EvidenceGoldRow {
  return {
    schema_version: EVIDENCE_GOLD_SCHEMA_VERSION,
    question_id: questionId,
    exact_chunk_ids: clusters.map((cluster) => cluster.ids[0]!),
    evidence: clusters.map((cluster) => ({
      evidence_key: cluster.key,
      chunk_ids: cluster.ids,
      artifact_ids: cluster.ids.map((id) => id.split("#")[0]!),
    })),
  } satisfies EvidenceGoldRow;
}

function arm(armName: TraceArmList["arm"], chunkIds: readonly string[]): TraceArmList {
  return {
    arm: armName,
    variant: "original",
    candidates: chunkIds.map((chunkId, index) => ({
      chunk_id: chunkId,
      score: 1,
      rank: index + 1,
    })),
  };
}

function row(input: {
  questionId: string;
  arms: TraceArmList[];
  pool: readonly string[];
}): RetrievalTraceRow {
  return {
    question_id: input.questionId,
    query: "query",
    retrieval_config_hash: "cfg",
    config: "config",
    authority_policy: "policy",
    diagnostics: {},
    candidate_chunk_ids: input.pool,
    candidate_arms: input.arms,
    candidate_order: input.pool.map((chunkId) => ({ chunkId })),
    chunks: [],
  };
}

describe("classifyEvidenceFates", () => {
  it("names the stage that lost each cluster", () => {
    const a1 = chunkId("Q1", "indications");
    const a2 = chunkId("Q2", "indications");
    const a3 = chunkId("Q3", "indications");
    const a4 = chunkId("Q4", "indications");
    const gold = indexEvidenceGold([
      goldRow("Q-1", [{ key: "k1", ids: [a1] }]),
      goldRow("Q-2", [{ key: "k2", ids: [a2] }]),
      goldRow("Q-3", [{ key: "k3", ids: [a3] }]),
      goldRow("Q-4", [{ key: "k4", ids: [a4] }]),
    ]);
    const fates = classifyEvidenceFates({
      rows: [
        // The gold chunk is the third candidate and inside the top 10.
        row({
          questionId: "Q-1",
          arms: [arm("dense", [chunkId("Q1", "dosage"), chunkId("Q1", "notice"), a1])],
          pool: [chunkId("Q1", "dosage"), chunkId("Q1", "notice"), a1],
        }),
        // It reached the pool but the reranker put it at 11.
        row({
          questionId: "Q-2",
          arms: [arm("dense", [a2])],
          pool: [...Array.from({ length: 10 }, (_, index) => chunkId("Q2", `x${index}`)), a2],
        }),
        // It is dense rank 1 but fusion dropped it from the pool.
        row({ questionId: "Q-3", arms: [arm("dense", [a3])], pool: [chunkId("Q3", "x")] }),
        // No arm returned it at all.
        row({
          questionId: "Q-4",
          arms: [arm("dense", [chunkId("Q4", "x")])],
          pool: [chunkId("Q4", "x")],
        }),
      ],
      gold,
      languageByQuestion: new Map(),
    });

    expect(fates.map((fate) => fate.fate)).toEqual([
      "found",
      "rerank-loss",
      "fusion-loss",
      "arm-miss",
    ]);
    expect(fates[2]).toMatchObject({ best_arm: "dense", best_arm_rank: 1, pool_rank: null });
  });

  it("counts a mirrored cluster once and keeps its best rank", () => {
    const primary = chunkId("Q1", "indications");
    const mirror = chunkId("Q1", "mirror");
    const gold = indexEvidenceGold([goldRow("Q-1", [{ key: "k1", ids: [primary, mirror] }])]);
    const fates = classifyEvidenceFates({
      rows: [
        row({
          questionId: "Q-1",
          arms: [arm("dense", [mirror]), arm("lexical", [primary])],
          pool: [
            ...Array.from({ length: 9 }, (_, index) => chunkId("Q1", `x${index}`)),
            mirror,
            primary,
          ],
        }),
      ],
      gold,
      languageByQuestion: new Map(),
    });

    expect(fates).toHaveLength(1);
    // The mirror is pool rank 10 and the primary is 11: the cluster is found.
    expect(fates[0]).toMatchObject({ fate: "found", pool_rank: 10 });
  });

  it("reports the best arm rank across every arm list", () => {
    const goldChunk = chunkId("Q1", "indications");
    const gold = indexEvidenceGold([goldRow("Q-1", [{ key: "k1", ids: [goldChunk] }])]);
    const fates = classifyEvidenceFates({
      rows: [
        row({
          questionId: "Q-1",
          arms: [
            arm("lexical", [chunkId("Q1", "x"), chunkId("Q1", "y"), goldChunk]),
            arm("dense", [goldChunk]),
          ],
          pool: [chunkId("Q1", "x")],
        }),
      ],
      gold,
      languageByQuestion: new Map(),
    });
    expect(fates[0]).toMatchObject({ best_arm: "dense", best_arm_rank: 1 });
  });

  it("honours a custom top-k", () => {
    const goldChunk = chunkId("Q1", "indications");
    const gold = indexEvidenceGold([goldRow("Q-1", [{ key: "k1", ids: [goldChunk] }])]);
    const fates = classifyEvidenceFates({
      rows: [
        row({
          questionId: "Q-1",
          arms: [arm("dense", [goldChunk])],
          pool: [
            ...Array.from({ length: 11 }, (_, index) => chunkId("Q1", `x${index}`)),
            goldChunk,
          ],
        }),
      ],
      gold,
      languageByQuestion: new Map(),
      topK: 12,
    });
    expect(fates[0]?.fate).toBe("found");
  });

  it("treats a missing arm record as an arm miss, never as found", () => {
    const goldChunk = chunkId("Q1", "indications");
    const gold = indexEvidenceGold([goldRow("Q-1", [{ key: "k1", ids: [goldChunk] }])]);
    const fates = classifyEvidenceFates({
      rows: [
        {
          ...row({ questionId: "Q-1", arms: [], pool: [] }),
          candidate_arms: undefined,
        },
      ],
      gold,
      languageByQuestion: new Map(),
    });
    expect(fates[0]?.fate).toBe("arm-miss");
  });
});

describe("summarizeFates", () => {
  const found = chunkId("Q1", "indications");
  const missed = chunkId("Q2", "indications");
  const foundInTwo = chunkId("Q2", "dosage");
  const fates = classifyEvidenceFates({
    rows: [
      row({ questionId: "Q-1", arms: [arm("dense", [found])], pool: [found] }),
      row({ questionId: "Q-2", arms: [arm("dense", [foundInTwo])], pool: [foundInTwo] }),
    ],
    gold: indexEvidenceGold([
      goldRow("Q-1", [{ key: "k1", ids: [found] }]),
      goldRow("Q-2", [
        { key: "k2", ids: [missed] },
        { key: "k3", ids: [foundInTwo] },
      ]),
    ]),
    languageByQuestion: new Map([
      ["Q-1", "fr"],
      ["Q-2", "ar"],
    ]),
  });

  it("counts each fate once", () => {
    const summary = summarizeFates(fates);
    expect(summary).toMatchObject({
      questions: 2,
      clusters: 3,
      found: 2,
      rerankLoss: 0,
      fusionLoss: 0,
      armMiss: 1,
    });
    expect(summary.foundShare).toBeCloseTo(2 / 3, 10);
  });

  it("groups by language in stable order", () => {
    const byLanguage = summarizeFatesByLanguage(fates);
    expect(Object.keys(byLanguage)).toEqual(["ar", "fr"]);
    expect(byLanguage.ar?.clusters).toBe(2);
    expect(byLanguage.fr?.found).toBe(1);
  });
});
