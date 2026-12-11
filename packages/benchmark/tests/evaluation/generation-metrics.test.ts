import { afterAll, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  computeGenerationMetrics,
  DEFAULT_ANSWER_RUNS,
  summarizeGeneration,
  type AnswerMetricRecord,
} from "../../src/evaluation/generation-metrics";
import { computeCitationCompleteness } from "../../src/evaluation/citation-completeness";
import type { JudgeRunner } from "../../src/evaluation/judge";
import type { EvidencePassage } from "../../src/dataset/schema";

const PACKAGE_ROOT = join(import.meta.dir, "..", "..");
const FIXTURE_ROOT = join(import.meta.dir, "..", "fixtures", "generation-metrics");

/**
 * Fixture run ids. They are passed explicitly, so the test never depends on the
 * gitignored `runs/` directory of a developer checkout.
 */
const FIXTURE_RUNS = {
  raw: "raw-fixture",
  oracle: "oracle-fixture",
  "rag-rerank": "rag-rerank-fixture",
};

const tempDirs: string[] = [];
afterAll(async () => {
  for (const dir of tempDirs) await rm(dir, { recursive: true, force: true });
});

/** Assembles a self-contained package root from the committed test fixtures. */
async function createFixturePackageRoot(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "generation-metrics-"));
  tempDirs.push(dir);
  await mkdir(join(dir, "data", "v1"), { recursive: true });
  for (const name of ["questions.jsonl", "gold_annotations.jsonl"]) {
    await cp(join(FIXTURE_ROOT, "data", "v1", name), join(dir, "data", "v1", name));
  }
  await cp(join(FIXTURE_ROOT, "runs"), join(dir, "runs"), { recursive: true });
  return dir;
}

function fixtureTracePaths(): { base: string; graph: string } {
  const trace = join(FIXTURE_ROOT, "retrieval-trace.jsonl");
  return { base: trace, graph: trace };
}

function evidence(id: string, text: string): EvidencePassage {
  return {
    evidence_id: id,
    text,
    source_id: "SRC_TEST",
    source_name: "Test",
    section_code: "indications",
    chunk_id: null,
  };
}

function record(overrides: Partial<AnswerMetricRecord>): AnswerMetricRecord {
  return {
    arm: "rag-rerank",
    run_id: "run-x",
    question_id: "Q-1",
    response_content_hash: "h",
    evidence_passage_count: 1,
    citation: computeCitationCompleteness({
      answer: "Amlodipine is a calcium channel blocker [E1].",
      question: "What is amlodipine?",
      evidence: [evidence("E1", "Amlodipine is a calcium channel blocker.")],
      expectedFacts: ["calcium channel blocker"],
    }),
    judge: { status: "not_requested" },
    ...overrides,
  };
}

describe("summarizeGeneration", () => {
  it("keeps raw out of citation denominators and no-claim answers out of the faithfulness rate", () => {
    const records: AnswerMetricRecord[] = [
      record({
        arm: "raw",
        citation: null,
        judge: { status: "not_applicable" },
      }),
      record({
        judge: {
          status: "scored",
          cached: false,
          no_claim: false,
          claims: [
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
          ],
        },
      }),
      record({
        arm: "rag",
        judge: { status: "scored", cached: true, no_claim: true, claims: [] },
      }),
    ];
    const summary = summarizeGeneration(records, true);
    expect(summary.answers).toBe(3);
    expect(summary.citation.applicable_answers).toBe(2);
    expect(summary.citation.markers_total).toBe(2);
    expect(summary.citation.supported).toBe(2);
    expect(summary.citation.precision_rate).toBe(1);
    expect(summary.citation.fact_coverage).toBe(1);
    expect(summary.faithfulness.no_claim_answers).toBe(1);
    expect(summary.faithfulness.supported).toBe(1);
    expect(summary.faithfulness.unsupported).toBe(1);
    expect(summary.faithfulness.rate).toBe(0.5);
    expect(summary.judge.cache_hits).toBe(1);
    expect(summary.judge.api_calls).toBe(1);
  });
});

describe("computeGenerationMetrics over the fixture package", () => {
  it("scores the raw arm as not applicable and the retrieval arm with a bounded proxy", async () => {
    const packageRoot = await createFixturePackageRoot();
    const report = await computeGenerationMetrics({
      packageRoot,
      arms: ["raw", "rag-rerank"],
      runs: FIXTURE_RUNS,
      limit: 3,
      tracePaths: fixtureTracePaths(),
    });
    expect(report.answers).toHaveLength(6);
    expect(report.dataset_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(report.annotations_hash).toMatch(/^[a-f0-9]{64}$/);
    const raw = report.answers.filter((answer) => answer.arm === "raw");
    expect(raw.every((answer) => answer.citation === null)).toBe(true);
    const retrieval = report.answers.filter((answer) => answer.arm === "rag-rerank");
    expect(retrieval.every((answer) => answer.citation?.applicable === true)).toBe(true);
    expect(retrieval.every((answer) => answer.evidence_passage_count === 3)).toBe(true);
    for (const answer of retrieval) {
      expect(answer.citation!.precision.rate).toBe(1);
      expect(answer.citation!.coverage.fact_rate).toBe(1);
    }
    expect(report.arms.find((arm) => arm.arm === "rag-rerank")!.citation.precision_rate).toBe(1);
  });

  it("attaches judge outcomes to the matching answer and records the judge identity", async () => {
    const packageRoot = await createFixturePackageRoot();
    const judge: JudgeRunner = {
      async judge(input) {
        return {
          arm: input.arm,
          question_id: input.questionId,
          status: "scored",
          cache_key: "k",
          cached: true,
          provider: "p",
          model: "m",
          prompt_version: "v",
          no_claim: false,
          claims: [],
          usage: {},
          finish_reason: "stop",
        };
      },
      stats: () => ({ hits: 0, misses: 0 }),
    };
    const report = await computeGenerationMetrics({
      packageRoot,
      arms: ["oracle"],
      runs: FIXTURE_RUNS,
      limit: 2,
      judge,
      judgeIdentity: { provider: "p", model: "m", baseUrl: "b" },
      judgeConcurrency: 1,
    });
    expect(report.answers).toHaveLength(2);
    expect(report.answers.every((answer) => answer.judge.status === "scored")).toBe(true);
    expect(report.judge_identity?.model).toBe("m");
    expect(report.judge_identity?.concurrency).toBe(1);
  });

  it("fails loudly on a run id that does not exist", async () => {
    const packageRoot = await createFixturePackageRoot();
    expect(
      computeGenerationMetrics({
        packageRoot,
        arms: ["raw"],
        runs: { raw: "missing-run" },
      }),
    ).rejects.toThrow(/missing-run not found/);
  });
});

/**
 * Separate, explicit path for a developer checkout that still has the
 * gitignored answer artifacts. The default `bun test` in CI shows this whole
 * block as skipped; `BENCHMARK_REQUIRE_REAL_RUNS=1` turns an absent artifact
 * into a failure instead.
 */
const realArtifactsPresent =
  existsSync(join(PACKAGE_ROOT, "runs", DEFAULT_ANSWER_RUNS.raw, "responses.jsonl")) &&
  existsSync(join(PACKAGE_ROOT, "runs", DEFAULT_ANSWER_RUNS["rag-rerank"], "responses.jsonl"));
const requireRealArtifacts = process.env.BENCHMARK_REQUIRE_REAL_RUNS === "1";

if (!realArtifactsPresent) {
  console.log(
    "[generation-metrics] real run artifacts absent (runs/ is gitignored); the real-artifact replay test is skipped. Set BENCHMARK_REQUIRE_REAL_RUNS=1 to require it.",
  );
}

const realDescribe = realArtifactsPresent ? describe : describe.skip;
realDescribe("computeGenerationMetrics over the real answer artifacts (developer disk)", () => {
  it("replays the real runs when they are present", async () => {
    const report = await computeGenerationMetrics({
      packageRoot: PACKAGE_ROOT,
      arms: ["raw", "rag-rerank"],
      limit: 3,
    });
    expect(report.answers).toHaveLength(6);
    expect(report.dataset_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(report.annotations_hash).toMatch(/^[a-f0-9]{64}$/);
    const raw = report.answers.filter((answer) => answer.arm === "raw");
    expect(raw.every((answer) => answer.citation === null)).toBe(true);
    const retrieval = report.answers.filter((answer) => answer.arm === "rag-rerank");
    expect(retrieval.every((answer) => answer.citation?.applicable === true)).toBe(true);
    expect(retrieval.every((answer) => answer.evidence_passage_count === 3)).toBe(true);
    for (const answer of retrieval) {
      const precision = answer.citation!.precision.rate;
      if (precision !== null) {
        expect(precision).toBeGreaterThanOrEqual(0);
        expect(precision).toBeLessThanOrEqual(1);
      }
    }
  });
});

if (requireRealArtifacts && !realArtifactsPresent) {
  it("requires the real answer artifacts", () => {
    throw new Error(
      "BENCHMARK_REQUIRE_REAL_RUNS=1 but packages/benchmark/runs/ has no answer artifacts",
    );
  });
}
