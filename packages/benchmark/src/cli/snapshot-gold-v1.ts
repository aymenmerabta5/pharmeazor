/**
 * Freeze the raw text of the V1 gold chunks.
 *
 *   POSTGRES_DB=pharmeazor bun run retrieval:gold:v1:snapshot
 *
 * V2 gold cannot be built from V1 chunk ids alone: the text a V1 label points
 * at is the only bridge to the V2 chunks that now cover it. This snapshot is
 * small, deterministic for the frozen V1 index, and committed so the remap does
 * not need the V1 database.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { sql } from "drizzle-orm";
import { db, pool } from "@repo/database";
import { GoldAnnotationSchema, type GoldAnnotation } from "../dataset/schema";
import { sha256 } from "../shared/hash";

const GOLD_V1 = resolve("packages/benchmark/data/v1/gold_annotations.jsonl");
const OUTPUT = resolve("packages/benchmark/data/v2/v1-gold-chunks.json");
const SCHEMA_VERSION = "retrieval-gold-v1-chunks" as const;

interface ChunkRow {
  readonly chunk_id: string;
  readonly artifact_id: string;
  readonly content: string;
  readonly content_hash: string;
  readonly language: string;
  readonly medicine_ids: string[] | null;
}

async function readGold(): Promise<GoldAnnotation[]> {
  const text = await readFile(GOLD_V1, "utf8");
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      const parsed = GoldAnnotationSchema.safeParse(JSON.parse(line));
      if (!parsed.success) {
        throw new Error(`gold line ${index + 1}: ${parsed.error.message}`);
      }
      return parsed.data;
    });
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const gold = await readGold();
  const ids = [...new Set(gold.flatMap((row) => row.relevant_chunk_ids))].sort();

  const result = await db.execute(sql`
    SELECT chunk_id, artifact_id, content, content_hash, language, medicine_ids
    FROM retrieval_chunks
  `);
  const corpus = result.rows as unknown as ChunkRow[];
  const byId = new Map(corpus.map((row) => [row.chunk_id, row]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new Error(`gold chunk ids missing from the V1 index: ${missing.join(", ")}`);
  }

  const chunks = ids.map((id) => {
    const row = byId.get(id)!;
    return {
      chunk_id: row.chunk_id,
      artifact_id: row.artifact_id,
      content: row.content,
      content_hash: row.content_hash,
      language: row.language,
      medicine_ids: row.medicine_ids ?? [],
    };
  });
  const goldText = await readFile(GOLD_V1, "utf8");
  const corpusFingerprint = sha256(
    corpus
      .map((chunk) => `${chunk.chunk_id}\u0000${chunk.content_hash}`)
      .sort()
      .join("\n"),
  );
  const payload = {
    schema_version: SCHEMA_VERSION,
    source_gold: "packages/benchmark/data/v1/gold_annotations.jsonl",
    source_gold_hash: sha256(goldText),
    corpus_chunks: corpus.length,
    corpus_fingerprint: corpusFingerprint,
    chunks,
  };
  const text = `${JSON.stringify(payload, null, 2)}\n`;

  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun: true,
          chunks: chunks.length,
          corpusChunks: corpus.length,
          corpusFingerprint,
          output: OUTPUT,
        },
        null,
        2,
      ),
    );
    return;
  }

  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, text, "utf8");
  console.log(
    JSON.stringify(
      {
        ok: true,
        dryRun: false,
        chunks: chunks.length,
        corpusChunks: corpus.length,
        corpusFingerprint,
        output: OUTPUT,
      },
      null,
      2,
    ),
  );
}

main()
  .then(async () => {
    await pool.end();
  })
  .catch(async (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    await pool.end().catch(() => undefined);
    process.exitCode = 1;
  });
