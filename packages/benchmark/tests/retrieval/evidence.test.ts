import { describe, expect, it } from "bun:test";
import {
  EVIDENCE_GOLD_SCHEMA_VERSION,
  EvidenceGoldRowSchema,
  computeEvidenceMetrics,
  evidenceKeyFor,
  indexEvidenceGold,
  labelEvidenceKeyFor,
  normalizeEvidenceText,
  parseEvidenceGoldJsonl,
  type EvidenceGoldRow,
} from "../../src/retrieval/evidence";
import type { RetrievalTraceRow, TraceChunk } from "../../src/retrieval/types";

const A = "ART__SRC#indications-0#1";
const B = "MIRROR__SRC#indications-0#2";
const C = "OTHER__SRC#dosage-0#3";

function chunk(chunkId: string, artifactId: string, rank = 1): TraceChunk {
  return {
    rank,
    chunk_id: chunkId,
    artifact_id: artifactId,
    section_code: "indications",
    citation_label: artifactId,
    text: `text ${chunkId}`,
    injection_risk: false,
    scores: {},
  };
}

function goldRow(questionId: string, exact: string[], clusters: { key: string; ids: string[] }[]) {
  return {
    schema_version: EVIDENCE_GOLD_SCHEMA_VERSION,
    question_id: questionId,
    exact_chunk_ids: exact,
    evidence: clusters.map((cluster) => ({
      evidence_key: cluster.key,
      chunk_ids: cluster.ids,
      artifact_ids: cluster.ids.map((id) => id.split("#")[0]!),
    })),
  } satisfies EvidenceGoldRow;
}

function traceRow(
  questionId: string,
  chunks: TraceChunk[],
  candidates: string[],
  elapsedMs = 100,
): RetrievalTraceRow {
  return {
    question_id: questionId,
    query: "q",
    retrieval_config_hash: "cfg",
    config: "test",
    authority_policy: "test",
    diagnostics: { elapsedMs },
    candidate_chunk_ids: candidates,
    chunks,
  };
}

describe("normalizeEvidenceText", () => {
  it("collapses whitespace and folds compatibility forms", () => {
    expect(normalizeEvidenceText("  Dose\u00a0  maximale\n\n3,5 g  ")).toBe("Dose maximale 3,5 g");
    expect(normalizeEvidenceText("３５ mg")).toBe("35 mg");
  });

  it("preserves digits and punctuation so different doses never collapse", () => {
    expect(evidenceKeyFor("3,5 g")).not.toBe(evidenceKeyFor("35 g"));
    expect(evidenceKeyFor("ne pas dépasser")).not.toBe(evidenceKeyFor("dépasser"));
  });
});

describe("EvidenceGoldRowSchema", () => {
  it("accepts a well-formed row and rejects unknown fields", () => {
    const row = goldRow("Q-1", [A], [{ key: evidenceKeyFor("t"), ids: [A] }]);
    expect(EvidenceGoldRowSchema.safeParse(row).success).toBe(true);
    expect(EvidenceGoldRowSchema.safeParse({ ...row, extra: 1 }).success).toBe(false);
  });

  it("rejects a malformed evidence key and an invalid chunk id", () => {
    const base = goldRow("Q-1", [A], [{ key: "a".repeat(64), ids: [A] }]);
    expect(EvidenceGoldRowSchema.safeParse(base).success).toBe(true);
    expect(
      EvidenceGoldRowSchema.safeParse({
        ...base,
        evidence: [{ ...base.evidence[0], evidence_key: "nope" }],
      }).success,
    ).toBe(false);
    expect(
      EvidenceGoldRowSchema.safeParse({ ...base, exact_chunk_ids: ["not-a-chunk"] }).success,
    ).toBe(false);
  });

  it("parses JSONL and names the failing line", () => {
    const row = goldRow("Q-1", [A], [{ key: evidenceKeyFor("t"), ids: [A] }]);
    expect(parseEvidenceGoldJsonl(`${JSON.stringify(row)}\n`)).toHaveLength(1);
    expect(() => parseEvidenceGoldJsonl(`${JSON.stringify(row)}\n{"bad":true}\n`)).toThrow(
      /line 2/,
    );
  });

  it("refuses duplicate questions and records a chunk that covers two labels", () => {
    const row = goldRow("Q-1", [A], [{ key: evidenceKeyFor("t"), ids: [A] }]);
    expect(() => indexEvidenceGold([row, row])).toThrow(/duplicate evidence gold row/);

    // A V2 chunk can cover the overlap of two V1 labels. It carries both keys
    // and a hit on it credits both, so this is legal rather than a conflict.
    const overlapping = goldRow(
      "Q-2",
      [A],
      [
        { key: evidenceKeyFor("t"), ids: [A] },
        { key: evidenceKeyFor("u"), ids: [A] },
      ],
    );
    const indexed = indexEvidenceGold([overlapping]);
    expect(indexed.keysByChunkId.get(A)).toEqual([evidenceKeyFor("t"), evidenceKeyFor("u")]);
  });
});

describe("computeEvidenceMetrics", () => {
  const keyA = evidenceKeyFor("mirrored passage");
  const keyC = evidenceKeyFor("other passage");
  const gold = indexEvidenceGold([
    goldRow("Q-1", [A], [{ key: keyA, ids: [A, B] }]),
    goldRow("Q-2", [C], [{ key: keyC, ids: [C] }]),
  ]);

  const rows: RetrievalTraceRow[] = [
    // The retriever returned the mirror, not the V1-labelled id: exact recall
    // misses, evidence recall hits.
    traceRow("Q-1", [chunk(B, "MIRROR", 1)], [B, B, C], 100),
    traceRow("Q-2", [chunk(C, "OTHER", 1), chunk(A, "ART", 2)], [C], 300),
  ];

  const metrics = computeEvidenceMetrics({
    rows,
    gold,
    languageByQuestion: new Map([
      ["Q-1", "fr"],
      ["Q-2", "en"],
    ]),
    configHash: "cfg",
    traceHash: "trace",
  });

  it("scores exact ids and evidence clusters separately", () => {
    expect(metrics.questions).toBe(2);
    expect(metrics.averages["exact_recall@1"]).toBe(0.5);
    expect(metrics.averages["evidence_recall@1"]).toBe(1);
    expect(metrics.averages.exact_mrr).toBe(0.5);
    expect(metrics.averages.evidence_mrr).toBe(1);
    expect(metrics.averages["exact_precision@10"]).toBeCloseTo(0.05, 10);
    expect(metrics.averages["evidence_precision@10"]).toBeCloseTo(0.1, 10);
  });

  it("reports candidate recall before the result limit", () => {
    expect(metrics.averages["candidate_exact_recall@50"]).toBe(0.5);
    expect(metrics.averages["candidate_evidence_recall@50"]).toBe(1);
  });

  it("counts a mirrored cluster once when both chunks are candidates", () => {
    // A and B are two indexed copies of one passage. Returning both is one
    // piece of evidence, not two: recall is a share of relevant clusters and
    // can never exceed 1.
    const mirrored = computeEvidenceMetrics({
      rows: [traceRow("Q-1", [chunk(A, "ART", 1), chunk(B, "MIRROR", 2)], [A, B])],
      gold,
      languageByQuestion: new Map([["Q-1", "fr"]]),
      configHash: "cfg",
      traceHash: "trace",
    });
    expect(mirrored.per_question[0]?.metrics.candidateEvidence).toBe(1);
    expect(mirrored.averages["candidate_evidence_recall@50"]).toBe(1);
    expect(mirrored.averages["candidate_evidence_recall@pool"]).toBe(1);
    for (const row of mirrored.per_question) {
      for (const [name, value] of Object.entries(row.metrics)) {
        if (name === "candidatePool") continue;
        expect({ name, value: value <= 1 }).toEqual({ name, value: true });
      }
    }
  });

  it("uses the recorded rerank pool for pool-aware candidate recall", () => {
    const wide = computeEvidenceMetrics({
      rows: [
        {
          ...traceRow("Q-1", [chunk(B, "MIRROR", 1)], [B, C]),
          diagnostics: { elapsedMs: 100, rerankPool: 60 },
        },
      ],
      gold,
      languageByQuestion: new Map(),
      configHash: "cfg",
      traceHash: "trace",
    });
    expect(wide.averages.candidate_pool_size).toBe(60);
    expect(wide.averages["candidate_evidence_recall@pool"]).toBe(1);
    expect(wide.averages["candidate_exact_recall@pool"]).toBe(0);
  });

  it("keeps a recorded empty pool at zero", () => {
    // An empty arm list is a measured pool of zero, not a missing field. Falling
    // back to 50 would make the sparse-only mean pool five points too high.
    const empty = computeEvidenceMetrics({
      rows: [
        {
          ...traceRow("Q-1", [], []),
          diagnostics: { elapsedMs: 10, rerankPool: 0 },
        },
      ],
      gold,
      languageByQuestion: new Map(),
      configHash: "cfg",
      traceHash: "trace",
    });
    expect(empty.averages.candidate_pool_size).toBe(0);
    expect(empty.averages["candidate_evidence_recall@pool"]).toBe(0);
  });

  it("groups per language", () => {
    expect(metrics.per_language.fr?.questions).toBe(1);
    expect(metrics.per_language.fr?.["exact_recall@1"]).toBe(0);
    expect(metrics.per_language.fr?.["evidence_recall@1"]).toBe(1);
    expect(metrics.per_language.en?.["exact_recall@1"]).toBe(1);
  });

  it("measures diversity and latency", () => {
    expect(metrics.diversity.distinct_artifacts_top12).toBe(1.5);
    expect(metrics.diversity.duplicate_slots_top12).toBe(0);
    expect(metrics.diversity.max_artifact_share_top12).toBe(0.75);
    // Q-1 has [B, B, C]: one of three candidate slots repeats evidence.
    expect(metrics.diversity.duplicate_share_candidates50).toBeCloseTo(1 / 6, 10);
    expect(metrics.latency.mean_ms).toBe(200);
    expect(metrics.latency.p50_ms).toBe(100);
    expect(metrics.latency.p95_ms).toBe(300);
    expect(metrics.latency.max_ms).toBe(300);
  });

  it("names the missed evidence for the V1 miss", () => {
    const q1 = metrics.per_question.find((row) => row.question_id === "Q-1");
    expect(q1?.missed_exact).toEqual([A]);
    expect(q1?.missed_evidence).toEqual([]);
    expect(q1?.exact_hits).toEqual([]);
    expect(q1?.evidence_hits).toEqual([keyA]);
  });

  it("is invariant to swapping equally irrelevant neighbours", () => {
    // The GPU reranker returns the same input with scores that differ by up to
    // ~1.6e-4, so two non-gold chunks can exchange places between recordings.
    // That must not move a metric, or a re-record would look like a regression.
    const D = "NOISE__SRC#other-0#9";
    const E = "NOISE__SRC#other-0#8";
    const base = computeEvidenceMetrics({
      rows: [
        traceRow(
          "Q-2",
          [chunk(C, "OTHER", 1), chunk(D, "NOISE", 2), chunk(E, "NOISE", 3)],
          [C, D, E],
        ),
      ],
      gold,
      languageByQuestion: new Map(),
      configHash: "cfg",
      traceHash: "trace",
    });
    const swapped = computeEvidenceMetrics({
      rows: [
        traceRow(
          "Q-2",
          [chunk(C, "OTHER", 1), chunk(E, "NOISE", 2), chunk(D, "NOISE", 3)],
          [C, E, D],
        ),
      ],
      gold,
      languageByQuestion: new Map(),
      configHash: "cfg",
      traceHash: "trace",
    });
    expect(swapped.averages).toEqual(base.averages);
    expect(swapped.diversity).toEqual(base.diversity);
    expect(swapped.per_question[0]?.metrics).toEqual(base.per_question[0]?.metrics);
  });

  it("skips a trace row with no gold row", () => {
    const withExtra = computeEvidenceMetrics({
      rows: [...rows, traceRow("Q-9", [], [])],
      gold,
      languageByQuestion: new Map(),
      configHash: "cfg",
      traceHash: "trace",
    });
    expect(withExtra.questions).toBe(2);
  });
});

describe("label-group gold (cross-version)", () => {
  // One V1 label becomes two V2 chunks. The label is one unit of evidence, so
  // finding either piece counts once, and finding both is still one hit.
  const V1_LABEL = "MED001__SRC#indications-0#0";
  const V2_A = "MED001__SRC#indications-0#0";
  const V2_B = "MED001__SRC#indications-0#1";
  const key = labelEvidenceKeyFor(V1_LABEL);
  const gold = indexEvidenceGold([
    {
      schema_version: EVIDENCE_GOLD_SCHEMA_VERSION,
      question_id: "Q-1",
      exact_chunk_ids: [V2_A, V2_B],
      evidence: [{ evidence_key: key, chunk_ids: [V2_A, V2_B], artifact_ids: ["MED001__SRC"] }],
    },
  ]);

  it("derives a stable key from the V1 label, not from V2 text", () => {
    expect(labelEvidenceKeyFor(V1_LABEL)).toBe(key);
    expect(labelEvidenceKeyFor(`${V1_LABEL}b`)).not.toBe(key);
  });

  it("counts either descendant as the labelled evidence", () => {
    const metrics = computeEvidenceMetrics({
      rows: [
        traceRow("Q-1", [chunk(V2_B, "MED001__SRC", 1), chunk(V2_A, "MED001__SRC", 2)], [V2_B]),
      ],
      gold,
      languageByQuestion: new Map([["Q-1", "fr"]]),
      configHash: "cfg",
      traceHash: "trace",
    });
    expect(metrics.averages["evidence_recall@1"]).toBe(1);
    expect(metrics.averages["exact_recall@1"]).toBe(0.5);
    expect(metrics.averages["exact_recall@5"]).toBe(1);
    // Two descendants of one label are one duplicate evidence slot.
    expect(metrics.diversity.duplicate_slots_top12).toBe(1);
    expect(metrics.diversity.duplicate_share_candidates50).toBe(0);
  });
});
