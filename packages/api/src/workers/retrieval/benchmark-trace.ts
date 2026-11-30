/**
 * Record live retrieval results for the 50 benchmark questions.
 *
 * The output is a deterministic retrieval trace. It lets the benchmark's RAG
 * arm replay the exact passages the retriever returned, and lets the retrieval
 * gate compute recall/precision/MRR/nDCG without a running TEI or Postgres.
 */
import { createHash } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { describeFusionPolicy, RETRIEVAL_LIMITS, hnswEfSearch } from "@repo/services/retrieval";
import { readRetrievalRuntimeConfig } from "../../adapters/retrieval/config";
import { createRetrievalServiceFromEnv } from "../../composition/retrieval";

const DEFAULT_LIMIT = 12;
const DEFAULT_OUTPUT = resolve("packages/benchmark/data/v1/retrieval-trace.jsonl");

function argument(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index !== -1 && process.argv[index + 1] ? process.argv[index + 1]! : fallback;
}

interface QuestionRow {
  readonly question_id: string;
  readonly question: string;
}

async function readQuestions(path: string): Promise<QuestionRow[]> {
  const text = await readFile(path, "utf8");
  return text
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as QuestionRow);
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

async function main(): Promise<void> {
  const service = createRetrievalServiceFromEnv();
  const limit = Number(argument("limit", String(DEFAULT_LIMIT)));
  const output = resolve(argument("out", DEFAULT_OUTPUT));
  const configLabel = argument("config-label", "");
  const questions = await readQuestions("packages/benchmark/data/v1/questions.jsonl");
  const artifact = JSON.parse(
    await readFile("tooling/embedding-lab/output/embeddings/manifest.json", "utf8"),
  ) as { model?: { repo_id?: string; revision?: string } };
  // Record the resolved runtime values, not the raw environment. An unset
  // variable still selects a behaviour, and a trace that says "default" cannot
  // be attributed to a cell of the experiment matrix after the default moves.
  const runtime = readRetrievalRuntimeConfig(process.env);
  const descriptor = [
    artifact.model?.repo_id ?? "BAAI/bge-m3",
    artifact.model?.revision ?? "unknown",
    `reranker=${runtime.reranker?.model ?? "none"}`,
    `requireRerank=${runtime.requireRerank}`,
    `limit=${limit}`,
    describeFusionPolicy(runtime.fusion),
    // pgvector caps a scan at ef_search, so this value decides how deep the
    // dense arm can actually reach. A trace that omits it cannot be attributed
    // after the setting changes.
    `hnswEfSearch=${hnswEfSearch(RETRIEVAL_LIMITS.denseCandidates)}`,
    "identity=chunk-identity-v1",
    `dedupe=${runtime.dedupe}`,
    `queryVariants=${runtime.queryVariants}`,
    `graph=${runtime.graph !== null}`,
    ...(configLabel ? [`label=${configLabel}`] : []),
  ].join("|");
  const configHash = sha256(descriptor);
  await mkdir(dirname(output), { recursive: true });

  // Resume a partially written trace. A trace recorded under a different
  // configuration is never mixed into the same file.
  const kept: string[] = [];
  const done = new Set<string>();
  try {
    const text = await readFile(output, "utf8");
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      let row: { question_id?: string; retrieval_config_hash?: string };
      try {
        row = JSON.parse(line) as typeof row;
      } catch {
        // An interrupted append can leave a partial final line; drop it.
        continue;
      }
      if (row.retrieval_config_hash !== configHash) {
        throw new Error(
          `existing trace ${output} was produced with a different configuration; ` +
            `use a new --out or delete the file`,
        );
      }
      if (typeof row.question_id === "string") {
        kept.push(line);
        done.add(row.question_id);
      }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  // Rewrite once so a repaired file has no partial trailing line, then append
  // each new row as soon as it is produced.
  await writeFile(output, kept.length > 0 ? `${kept.join("\n")}\n` : "", "utf8");
  const resumed = done.size;

  let written = 0;
  for (const [index, question] of questions.entries()) {
    const position = index + 1;
    if (done.has(question.question_id)) {
      console.log(`[${position}/${questions.length}] ${question.question_id} cached`);
      continue;
    }
    const result = await service.search(
      { actorId: "benchmark-maintainer" },
      { query: question.question, limit, includeCandidateIds: true },
    );
    const line = JSON.stringify({
      question_id: question.question_id,
      query: question.question,
      retrieval_config_hash: configHash,
      config: descriptor,
      authority_policy: result.authorityPolicy,
      diagnostics: result.diagnostics,
      candidate_chunk_ids: result.candidateChunkIds ?? [],
      // Arm-level diagnostics: which list produced each candidate, at what
      // rank. Evaluation-only; the report does not need it, but an audit of a
      // regression does, and re-running the index to recover it is expensive.
      candidate_arms: (result.candidateArms ?? []).map((list) => ({
        arm: list.arm,
        variant: list.variant,
        candidates: list.candidates.map((candidate) => ({
          chunk_id: candidate.chunkId,
          score: candidate.score,
          rank: candidate.rank,
        })),
      })),
      candidate_order: result.candidateOrder ?? [],
      chunks: result.chunks.map((chunk, chunkIndex) => ({
        rank: chunkIndex + 1,
        chunk_id: chunk.chunkId,
        artifact_id: chunk.artifactId,
        section_code: chunk.sectionCode,
        citation_label: chunk.citation.label,
        text: chunk.contextualizedContent,
        medicine_ids: chunk.medicineIds,
        injection_risk: chunk.injectionRisk,
        scores: chunk.scores,
      })),
    });
    await appendFile(output, `${line}\n`, "utf8");
    written += 1;
    console.log(
      `[${position}/${questions.length}] ${question.question_id}: ` +
        `${result.chunks.length} chunks (${result.diagnostics.elapsedMs}ms)`,
    );
  }

  console.log(
    `trace_written=${output} questions=${kept.length + written} ` +
      `resumed=${resumed} new=${written} config=${configHash}`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
