/**
 * Offline fusion-policy sweep over a recorded retrieval trace.
 *
 * A trace produced with `includeCandidateIds` now records the dense, lexical
 * and graph lists exactly as they entered fusion. Re-fusing those lists under
 * another policy is deterministic and needs no Postgres, Neo4j or TEI call, so
 * a policy grid can be screened for candidate recall before spending reranker
 * time on it.
 *
 * This tool measures the candidate set only. It never claims a rerank result:
 * a policy that adds no gold candidate cannot improve reranked recall, but one
 * that adds a candidate may still fail to rank it.
 *
 * The baseline policy is replayed first and its candidate list must equal the
 * trace's recorded `candidate_chunk_ids`. That check is what keeps this tool
 * honest: if the recorded arm lists and the service's fusion ever diverge, the
 * sweep fails instead of reporting a number for a pipeline that never ran.
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  fuseWithPolicy,
  resolveFusionPolicy,
  type FusionPolicy,
  type PolicyInputList,
  type RetrievalArm,
} from "@repo/services/retrieval";

interface TraceArmCandidate {
  readonly chunk_id: string;
  readonly score: number;
  readonly rank: number;
}

interface TraceArmList {
  readonly arm: RetrievalArm;
  readonly variant: string;
  readonly candidates: readonly TraceArmCandidate[];
}

interface TraceRow {
  readonly question_id: string;
  readonly candidate_chunk_ids: readonly string[];
  readonly candidate_arms: readonly TraceArmList[];
}

interface QuestionRow {
  readonly question_id: string;
  readonly language: string;
}

interface GoldRow {
  readonly question_id: string;
  readonly exact_chunk_ids: readonly string[];
  readonly evidence: readonly {
    readonly evidence_key: string;
    readonly chunk_ids: readonly string[];
  }[];
}

interface PolicySpec {
  readonly name: string;
  readonly policy: Partial<FusionPolicy>;
}

function argument(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index !== -1 && process.argv[index + 1] ? process.argv[index + 1]! : fallback;
}

async function readJsonl<T>(path: string): Promise<T[]> {
  const text = await readFile(path, "utf8");
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      try {
        return JSON.parse(line) as T;
      } catch (cause) {
        throw new Error(`${path} line ${index + 1} is not valid JSON`, { cause });
      }
    });
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function average(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function percent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

/** Variant order as the service saw it: first appearance among the arm lists. */
function policyInputs(lists: readonly TraceArmList[]): PolicyInputList[] {
  const variantOrder = new Map<string, number>();
  for (const list of lists) {
    if (list.arm === "graph") continue;
    if (!variantOrder.has(list.variant)) variantOrder.set(list.variant, variantOrder.size);
  }
  return lists.map((list) => ({
    arm: list.arm,
    variant: list.variant,
    variantIndex: list.arm === "graph" ? 0 : (variantOrder.get(list.variant) ?? 0),
    candidates: list.candidates.map((candidate) => ({
      chunkId: candidate.chunk_id,
      score: candidate.score,
      rank: candidate.rank,
    })),
  }));
}

interface PolicyResult {
  readonly name: string;
  readonly policy: FusionPolicy;
  readonly candidate_pool_mean: number;
  readonly "candidate_exact_recall@pool": number;
  readonly "candidate_evidence_recall@pool": number;
  readonly delta_evidence_pp: number;
  readonly per_language: Record<
    string,
    {
      readonly questions: number;
      readonly "candidate_evidence_recall@pool": number;
      readonly "candidate_exact_recall@pool": number;
    }
  >;
  readonly gained: readonly { readonly question_id: string; readonly evidence_key: string }[];
  readonly lost: readonly { readonly question_id: string; readonly evidence_key: string }[];
}

function evaluate(
  rows: readonly TraceRow[],
  exactByQuestion: ReadonlyMap<string, ReadonlySet<string>>,
  evidenceByQuestion: ReadonlyMap<string, ReadonlySet<string>>,
  keyByChunkId: ReadonlyMap<string, string>,
  languageByQuestion: ReadonlyMap<string, string>,
  spec: PolicySpec,
  baselineHits: ReadonlySet<string> | null,
): { result: PolicyResult; hits: Set<string> } {
  const policy = resolveFusionPolicy(spec.policy);
  const exactScores: number[] = [];
  const evidenceScores: number[] = [];
  const pools: number[] = [];
  const byLanguage = new Map<string, { exact: number[]; evidence: number[] }>();
  const gained: Array<{ question_id: string; evidence_key: string }> = [];
  const lost: Array<{ question_id: string; evidence_key: string }> = [];
  const hits = new Set<string>();

  for (const row of rows) {
    const exactRelevant = exactByQuestion.get(row.question_id) ?? new Set<string>();
    const evidenceRelevant = evidenceByQuestion.get(row.question_id) ?? new Set<string>();
    const fused = fuseWithPolicy(policyInputs(row.candidate_arms), policy);
    const ids = unique(fused.map((candidate) => candidate.chunkId)).slice(
      0,
      policy.rerankCandidates,
    );
    const evidenceKeys = unique(ids.map((chunkId) => keyByChunkId.get(chunkId) ?? `id:${chunkId}`));
    const exactHits = ids.filter((chunkId) => exactRelevant.has(chunkId));
    const evidenceHits = evidenceKeys.filter((key) => evidenceRelevant.has(key));

    for (const key of evidenceHits) hits.add(`${row.question_id}\u0000${key}`);
    if (baselineHits) {
      for (const key of evidenceHits) {
        if (!baselineHits.has(`${row.question_id}\u0000${key}`)) {
          gained.push({ question_id: row.question_id, evidence_key: key });
        }
      }
      for (const key of evidenceRelevant) {
        if (baselineHits.has(`${row.question_id}\u0000${key}`) && !evidenceHits.includes(key)) {
          lost.push({ question_id: row.question_id, evidence_key: key });
        }
      }
    }

    const exactScore = exactRelevant.size === 0 ? 0 : exactHits.length / exactRelevant.size;
    const evidenceScore =
      evidenceRelevant.size === 0 ? 0 : evidenceHits.length / evidenceRelevant.size;
    exactScores.push(exactScore);
    evidenceScores.push(evidenceScore);
    pools.push(ids.length);

    const language = languageByQuestion.get(row.question_id) ?? "unknown";
    const block = byLanguage.get(language) ?? { exact: [], evidence: [] };
    block.exact.push(exactScore);
    block.evidence.push(evidenceScore);
    byLanguage.set(language, block);
  }

  const perLanguage: PolicyResult["per_language"] = {};
  for (const [language, block] of [...byLanguage.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    perLanguage[language] = {
      questions: block.evidence.length,
      "candidate_evidence_recall@pool": average(block.evidence),
      "candidate_exact_recall@pool": average(block.exact),
    };
  }

  return {
    result: {
      name: spec.name,
      policy,
      candidate_pool_mean: average(pools),
      "candidate_exact_recall@pool": average(exactScores),
      "candidate_evidence_recall@pool": average(evidenceScores),
      delta_evidence_pp: 0,
      per_language: perLanguage,
      gained,
      lost,
    },
    hits,
  };
}

const DEFAULT_POLICIES: readonly PolicySpec[] = [
  { name: "baseline-rrf", policy: {} },
  { name: "rrf-k20", policy: { rrfK: 20 } },
  { name: "rrf-k10", policy: { rrfK: 10 } },
  { name: "lexical-2x", policy: { weights: { dense: 1, lexical: 2, graph: 1 } } },
  { name: "dense-2x", policy: { weights: { dense: 2, lexical: 1, graph: 1 } } },
  { name: "graph-0.5x", policy: { weights: { dense: 1, lexical: 1, graph: 0.5 } } },
  {
    name: "reserved-graph-10",
    policy: {
      strategy: "reserved-graph",
      fusionCandidates: 50,
      graphReserved: 10,
      rerankCandidates: 60,
    },
  },
  {
    name: "reserved-graph-30",
    policy: {
      strategy: "reserved-graph",
      fusionCandidates: 50,
      graphReserved: 30,
      rerankCandidates: 80,
    },
  },
  { name: "union-100", policy: { strategy: "union", rerankCandidates: 100 } },
  { name: "union-130", policy: { strategy: "union", rerankCandidates: 130 } },
];

async function main(): Promise<void> {
  const tracePath = resolve(
    argument("trace", "packages/benchmark/data/v2/experiments/repro-control-2.jsonl"),
  );
  const goldPath = resolve(argument("gold", "packages/benchmark/data/v2/gold_evidence.jsonl"));
  const questionsPath = resolve(
    argument("questions", "packages/benchmark/data/v1/questions.jsonl"),
  );
  const out = resolve(argument("out", "packages/benchmark/data/v2/experiments/fusion-sweep.json"));
  const policiesArg = argument("policies", "");

  const rows = await readJsonl<TraceRow>(tracePath);
  const gold = await readJsonl<GoldRow>(goldPath);
  const questions = await readJsonl<QuestionRow>(questionsPath);
  const specs = policiesArg
    ? (JSON.parse(await readFile(resolve(policiesArg), "utf8")) as PolicySpec[])
    : DEFAULT_POLICIES;

  if (rows.some((row) => !Array.isArray(row.candidate_arms) || row.candidate_arms.length === 0)) {
    throw new Error(
      `trace ${tracePath} has no candidate_arms; regenerate it with the current benchmark-trace worker`,
    );
  }

  const exactByQuestion = new Map(
    gold.map((row) => [row.question_id, new Set(row.exact_chunk_ids)]),
  );
  const evidenceByQuestion = new Map(
    gold.map((row) => [
      row.question_id,
      new Set(row.evidence.map((cluster) => cluster.evidence_key)),
    ]),
  );
  const keyByChunkId = new Map<string, string>();
  for (const row of gold) {
    for (const cluster of row.evidence) {
      for (const chunkId of cluster.chunk_ids) keyByChunkId.set(chunkId, cluster.evidence_key);
    }
  }
  const languageByQuestion = new Map(questions.map((row) => [row.question_id, row.language]));

  // Replay the recorded baseline first and prove the replay is faithful.
  const baselineSpec = specs[0] ?? { name: "baseline-rrf", policy: {} };
  const baseline = evaluate(
    rows,
    exactByQuestion,
    evidenceByQuestion,
    keyByChunkId,
    languageByQuestion,
    baselineSpec,
    null,
  );
  for (const row of rows) {
    const policy = resolveFusionPolicy(baselineSpec.policy);
    const replayed = unique(
      fuseWithPolicy(policyInputs(row.candidate_arms), policy).map(
        (candidate) => candidate.chunkId,
      ),
    ).slice(0, policy.rerankCandidates);
    const recorded = unique(row.candidate_chunk_ids);
    if (replayed.join("\n") !== recorded.join("\n")) {
      throw new Error(
        `baseline replay diverged for ${row.question_id}: ` +
          `${replayed.length} replayed candidates vs ${recorded.length} recorded`,
      );
    }
  }

  const baselineEvidence = baseline.result["candidate_evidence_recall@pool"];
  const results: PolicyResult[] = [baseline.result];
  for (const spec of specs.slice(1)) {
    const evaluated = evaluate(
      rows,
      exactByQuestion,
      evidenceByQuestion,
      keyByChunkId,
      languageByQuestion,
      spec,
      baseline.hits,
    );
    results.push({
      ...evaluated.result,
      delta_evidence_pp:
        (evaluated.result["candidate_evidence_recall@pool"] - baselineEvidence) * 100,
    });
  }

  const report = {
    trace: tracePath,
    gold: goldPath,
    questions: rows.length,
    generated_at: new Date().toISOString(),
    policies: results,
  };
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  console.log(`# Fusion policy sweep (${rows.length} questions)`);
  console.log(`trace: ${tracePath}`);
  console.log("");
  console.log("| policy | pool | evidence R@pool | delta | exact R@pool | gained | lost |");
  console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const result of results) {
    console.log(
      `| ${result.name} | ${result.candidate_pool_mean.toFixed(1)} | ` +
        `${percent(result["candidate_evidence_recall@pool"])} | ` +
        `${result.delta_evidence_pp >= 0 ? "+" : ""}${result.delta_evidence_pp.toFixed(2)} pp | ` +
        `${percent(result["candidate_exact_recall@pool"])} | ` +
        `${result.gained.length} | ${result.lost.length} |`,
    );
  }
  console.log("");
  for (const result of results.slice(1)) {
    if (result.gained.length === 0 && result.lost.length === 0) continue;
    console.log(`## ${result.name}`);
    for (const hit of result.gained)
      console.log(`+ ${hit.question_id} ${hit.evidence_key.slice(0, 12)}`);
    for (const hit of result.lost)
      console.log(`- ${hit.question_id} ${hit.evidence_key.slice(0, 12)}`);
  }
  console.log(`\nwritten=${out}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
