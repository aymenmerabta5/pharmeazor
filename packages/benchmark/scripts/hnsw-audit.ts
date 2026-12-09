#!/usr/bin/env bun
/**
 * Compare pgvector HNSW search with an exact sequential scan.
 *
 *   POSTGRES_DB=pharmeazor \
 *     bun --conditions=react-server --env-file=.env.local \
 *     packages/benchmark/scripts/hnsw-audit.ts \
 *     --out packages/benchmark/runs/hnsw-audit-20261208
 *
 * The audit embeds the V1 questions through `RETRIEVAL_EMBEDDING_URL`, runs the
 * dense query with `LIMIT 50` against the database named by `POSTGRES_DB`, and
 * compares exact recall, gold recall and latency for several
 * `hnsw.ef_search` / `hnsw.iterative_scan` combinations.
 *
 * The HNSW index is created only with `--build-index`, so pointing the script
 * at the wrong database cannot change its schema silently. The script is a
 * diagnostic: it writes `exact.json` and `audit.json` under `--out` and does
 * not touch the retrieval tables.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pool } from "@repo/database";

const ROOT = resolve(import.meta.dirname, "../../..");
const DEFAULT_OUT = join(ROOT, "packages/benchmark/runs", `hnsw-audit-${timestamp()}`);

interface Question {
  question_id: string;
  language: string;
  question: string;
}
interface Annotation {
  question_id: string;
  relevant_chunk_ids: string[];
}

interface Options {
  readonly out: string;
  readonly questions: string;
  readonly gold: string;
  readonly limit: number;
  readonly model: string;
  readonly buildIndex: boolean;
}

function timestamp(): string {
  return new Date().toISOString().replace(/[-:]/gu, "").slice(0, 15);
}

function option(argv: readonly string[], name: string, fallback: string): string {
  const index = argv.indexOf(name);
  if (index < 0) return fallback;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${name} requires a value`);
  return value;
}

function parseOptions(argv: readonly string[]): Options {
  const limit = Number(option(argv, "--limit", "50"));
  if (!Number.isInteger(limit) || limit < 1) throw new Error("--limit must be a positive integer");
  const model =
    option(argv, "--model", process.env.RETRIEVAL_EMBEDDING_MODEL?.trim() ?? "") || "BAAI/bge-m3";
  return {
    out: resolve(option(argv, "--out", DEFAULT_OUT)),
    questions: resolve(
      option(argv, "--questions", join(ROOT, "packages/benchmark/data/v1/questions.jsonl")),
    ),
    gold: resolve(
      option(argv, "--gold", join(ROOT, "packages/benchmark/data/v1/gold_annotations.jsonl")),
    ),
    limit,
    model,
    buildIndex: argv.includes("--build-index"),
  };
}

const options = parseOptions(process.argv.slice(2));
const embeddingUrl = (process.env.RETRIEVAL_EMBEDDING_URL ?? "http://127.0.0.1:8081").replace(
  /\/+$/u,
  "",
);

const questions: Question[] = readFileSync(options.questions, "utf8")
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const annotations = new Map<string, string[]>();
for (const line of readFileSync(options.gold, "utf8").split(/\r?\n/).filter(Boolean)) {
  const row = JSON.parse(line) as Annotation;
  annotations.set(row.question_id, row.relevant_chunk_ids);
}

async function embed(text: string): Promise<string> {
  const response = await fetch(`${embeddingUrl}/embed`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ inputs: [text], truncate: true }),
  });
  if (!response.ok) throw new Error(`embed ${response.status}: ${await response.text()}`);
  const payload = (await response.json()) as number[][];
  return JSON.stringify(payload[0]);
}

const client = await pool.connect();

const sql = `
  SELECT c.chunk_id, (1 - (c.embedding <=> $1::halfvec))::float8 AS score
  FROM retrieval_chunks c
  WHERE c.embedding_model = $2 AND c.injection_risk = false
  ORDER BY c.embedding <=> $1::halfvec, c.chunk_id
  LIMIT ${options.limit}`;

interface RunRow {
  questionId: string;
  language: string;
  ids: string[];
  ms: number;
}

async function run(
  vectors: Map<string, string>,
  setup?: { ef: number; scan: string },
): Promise<RunRow[]> {
  const rows: RunRow[] = [];
  for (const question of questions) {
    const vector = vectors.get(question.question_id);
    if (!vector) throw new Error(`no embedding for ${question.question_id}`);
    const started = performance.now();
    if (setup) {
      await client.query("BEGIN");
      await client.query(
        "SELECT set_config('hnsw.ef_search', $1, true), set_config('hnsw.iterative_scan', $2, true)",
        [String(setup.ef), setup.scan],
      );
    }
    const result = await client.query<{ chunk_id: string }>(sql, [vector, options.model]);
    if (setup) await client.query("COMMIT");
    rows.push({
      questionId: question.question_id,
      language: question.language,
      ids: result.rows.map((row) => row.chunk_id),
      ms: performance.now() - started,
    });
  }
  return rows;
}

function summarize(label: string, rows: RunRow[], exact: RunRow[]) {
  const exactById = new Map(exact.map((row) => [row.questionId, row]));
  let overlap = 0;
  let overlapTotal = 0;
  let goldFound = 0;
  let goldTotal = 0;
  let short = 0;
  const latencies: number[] = [];
  for (const row of rows) {
    const base = exactById.get(row.questionId);
    if (!base) throw new Error(`exact run is missing ${row.questionId}`);
    const baseSet = new Set(base.ids);
    overlap += row.ids.filter((id) => baseSet.has(id)).length;
    overlapTotal += base.ids.length;
    const gold = annotations.get(row.questionId) ?? [];
    const rowSet = new Set(row.ids);
    goldFound += gold.filter((id) => rowSet.has(id)).length;
    goldTotal += gold.length;
    if (row.ids.length < options.limit) short += 1;
    latencies.push(row.ms);
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const p50 = sorted[Math.floor(sorted.length * 0.5)] ?? 0;
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  const result = {
    label,
    returned_full: rows.length - short,
    returned_short: short,
    exact_recall_at_limit: overlap / overlapTotal,
    gold_recall_at_limit: goldTotal === 0 ? null : goldFound / goldTotal,
    gold_found: goldFound,
    gold_total: goldTotal,
    p50_ms: Math.round(p50 * 10) / 10,
    p95_ms: Math.round(p95 * 10) / 10,
    mean_ms: Math.round((latencies.reduce((a, b) => a + b, 0) / latencies.length) * 10) / 10,
  };
  console.log(JSON.stringify(result));
  return result;
}

console.log(
  JSON.stringify({
    database: process.env.POSTGRES_DB ?? null,
    model: options.model,
    embeddingUrl,
    questions: questions.length,
    limit: options.limit,
    out: options.out,
  }),
);

const vectors = new Map<string, string>();
for (const question of questions) vectors.set(question.question_id, await embed(question.question));

const exact = await run(vectors);

const indexExists = await client.query(
  "SELECT 1 FROM pg_indexes WHERE indexname = 'retrieval_chunks_embedding_hnsw'",
);
let buildMs: number | null = null;
if (indexExists.rowCount === 0) {
  if (!options.buildIndex) {
    throw new Error(
      "the HNSW index is missing; rerun with --build-index to create it on this database",
    );
  }
  const started = performance.now();
  await client.query(
    "CREATE INDEX retrieval_chunks_embedding_hnsw ON retrieval_chunks USING hnsw (embedding halfvec_cosine_ops) WITH (m = 16, ef_construction = 64)",
  );
  buildMs = performance.now() - started;
  console.log("created HNSW index in", Math.round(buildMs), "ms");
} else {
  console.log("HNSW index already exists");
}

const variants = [];
for (const ef of [40, 100, 200]) {
  for (const scan of ["off", "strict_order"]) {
    const rows = await run(vectors, { ef, scan });
    variants.push({ ...summarize(`hnsw ef=${ef} scan=${scan}`, rows, exact), ef, scan });
  }
}

const after = await run(vectors);
const summary = {
  generatedAt: new Date().toISOString(),
  database: process.env.POSTGRES_DB ?? null,
  model: options.model,
  limit: options.limit,
  buildMs,
  before: summarize("exact-sequential", exact, exact),
  variants,
  after: summarize("hnsw default", after, exact),
};

mkdirSync(dirname(options.out), { recursive: true });
writeFileSync(join(options.out, "exact.json"), JSON.stringify({ rows: exact }, null, 2));
writeFileSync(join(options.out, "audit.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ wrote: options.out }));
client.release();
await pool.end();
