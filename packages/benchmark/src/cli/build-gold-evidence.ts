/**
 * Build the retrieval gold V2 evidence clusters from the live index.
 *
 *   bun run retrieval:gold:v2 --dry-run
 *   bun run retrieval:gold:v2
 *
 * The V1 labels stay untouched. For every labelled chunk this worker records
 * the set of indexed chunks whose normalized raw text is identical **and**
 * which belong to the same artifact or share a medicine id. The second
 * condition is what keeps repeated boilerplate from turning into evidence: two
 * products can carry the same sentence and still answer different questions.
 *
 * A labelled chunk that is missing from the index is reported, never mapped by
 * guess. The output is deterministic for a given index snapshot; the manifest
 * records the corpus fingerprint so a stale cluster file is visible.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { sql } from "drizzle-orm";
import { db, pool } from "@repo/database";
import { GoldAnnotationSchema, type GoldAnnotation } from "../dataset/schema";
import {
  EVIDENCE_GOLD_SCHEMA_VERSION,
  EVIDENCE_NORMALIZATION_VERSION,
  evidenceKeyFor,
  type EvidenceCluster,
  type EvidenceGoldRow,
} from "../retrieval/evidence";

const GOLD_V1 = resolve("packages/benchmark/data/v1/gold_annotations.jsonl");
const OUTPUT = resolve("packages/benchmark/data/v2/gold_evidence.jsonl");
const MANIFEST = resolve("packages/benchmark/data/v2/manifest.json");

interface ChunkRow {
  readonly chunk_id: string;
  readonly artifact_id: string;
  readonly content: string;
  readonly content_hash: string;
  readonly medicine_ids: string[] | null;
  readonly language: string;
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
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

  const result = await db.execute(sql`
    SELECT chunk_id, artifact_id, content, content_hash, medicine_ids, language
    FROM retrieval_chunks
    ORDER BY chunk_id
  `);
  const chunks = result.rows as unknown as ChunkRow[];

  const byKey = new Map<string, ChunkRow[]>();
  const byId = new Map<string, ChunkRow>();
  for (const chunk of chunks) {
    byId.set(chunk.chunk_id, chunk);
    const key = evidenceKeyFor(chunk.content);
    const group = byKey.get(key) ?? [];
    group.push(chunk);
    byKey.set(key, group);
  }

  const missing: string[] = [];
  const rows: EvidenceGoldRow[] = [];
  let referenceCount = 0;
  let uniqueIdRefs = 0;
  let clusterCount = 0;
  let mirroredChunkCount = 0;
  let crossArtifactClusters = 0;
  const clusterSizes: number[] = [];
  const globalExactIds = new Set<string>();

  for (const annotation of gold) {
    const exactChunkIds = annotation.relevant_chunk_ids;
    referenceCount += exactChunkIds.length;
    const uniqueIds = [...new Set(exactChunkIds)];
    uniqueIdRefs += uniqueIds.length;
    for (const chunkId of uniqueIds) globalExactIds.add(chunkId);

    const clusters = new Map<string, EvidenceCluster>();
    for (const chunkId of uniqueIds) {
      const chunk = byId.get(chunkId);
      if (!chunk) {
        missing.push(chunkId);
        continue;
      }
      const key = evidenceKeyFor(chunk.content);
      if (clusters.has(key)) continue;
      const members = (byKey.get(key) ?? []).filter(
        (candidate) =>
          candidate.artifact_id === chunk.artifact_id ||
          (chunk.medicine_ids ?? []).some((medicine) =>
            (candidate.medicine_ids ?? []).includes(medicine),
          ),
      );
      const artifactIds = [...new Set(members.map((member) => member.artifact_id))].sort();
      if (artifactIds.length > 1) crossArtifactClusters += 1;
      mirroredChunkCount += Math.max(0, members.length - 1);
      clusterSizes.push(members.length);
      clusters.set(key, {
        evidence_key: key,
        chunk_ids: members.map((member) => member.chunk_id).sort(),
        artifact_ids: artifactIds,
      });
    }

    if (clusters.size === 0) continue;
    clusterCount += clusters.size;
    rows.push({
      schema_version: EVIDENCE_GOLD_SCHEMA_VERSION,
      question_id: annotation.question_id,
      exact_chunk_ids: exactChunkIds,
      evidence: [...clusters.values()].sort((left, right) =>
        left.evidence_key.localeCompare(right.evidence_key),
      ),
    });
  }

  const corpusFingerprint = sha256(
    chunks
      .map((chunk) => `${chunk.chunk_id}\u0000${chunk.content_hash}`)
      .sort()
      .join("\n"),
  );
  const output = rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
  const goldHash = sha256(output);

  // Corpus-level duplicate diagnostic. This is not gold: it measures how much
  // exact-text repetition the index carries, so a dedup change has a baseline.
  const duplicateGroups = [...byKey.values()].filter((group) => group.length > 1);
  const crossArtifactGroups = duplicateGroups.filter(
    (group) => new Set(group.map((chunk) => chunk.artifact_id)).size > 1,
  );

  const summary = {
    questions: rows.length,
    references: referenceCount,
    uniqueExactIdRefs: uniqueIdRefs,
    globalUniqueExactIds: globalExactIds.size,
    evidenceClusters: clusterCount,
    mirroredChunks: mirroredChunkCount,
    crossArtifactClusters,
    meanClusterSize:
      clusterSizes.length === 0
        ? 0
        : Number(
            (clusterSizes.reduce((total, size) => total + size, 0) / clusterSizes.length).toFixed(
              2,
            ),
          ),
    maxClusterSize: clusterSizes.length === 0 ? 0 : Math.max(...clusterSizes),
    corpusExactDuplicateGroups: duplicateGroups.length,
    corpusExactDuplicateChunks: duplicateGroups.reduce((total, group) => total + group.length, 0),
    corpusCrossArtifactDuplicateGroups: crossArtifactGroups.length,
    missingChunkIds: [...new Set(missing)].sort(),
    corpusChunks: chunks.length,
    corpusFingerprint,
    goldHash,
    normalization: EVIDENCE_NORMALIZATION_VERSION,
    schemaVersion: EVIDENCE_GOLD_SCHEMA_VERSION,
  };

  if (dryRun) {
    console.log(JSON.stringify({ ok: true, dryRun: true, ...summary }, null, 2));
    return;
  }

  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, output, "utf8");
  await writeFile(
    MANIFEST,
    JSON.stringify(
      {
        ...summary,
        generatedAt: new Date().toISOString(),
        sourceGold: "packages/benchmark/data/v1/gold_annotations.jsonl",
        sourceGoldHash: sha256(await readFile(GOLD_V1, "utf8")),
        note: "Evidence clusters require identical normalized text and either the same artifact or an overlapping medicine id. No similarity threshold is used.",
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  console.log(JSON.stringify({ ok: true, dryRun: false, ...summary, output: OUTPUT }, null, 2));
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
