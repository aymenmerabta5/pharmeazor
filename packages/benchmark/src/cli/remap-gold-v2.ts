/**
 * Map the frozen V1 gold labels onto the V2 index by text containment.
 *
 *   POSTGRES_DB=pharmeazor_v2 bun run retrieval:gold:v2:remap
 *
 * The V1 annotation stays untouched. A V2 chunk inherits a V1 label when the
 * labelled passage contains the V2 chunk, contains a long anchor at either edge
 * of it, or is itself contained in the V2 chunk. The edge anchor matters because
 * the two chunkers cut sections at different offsets: a V2 part that starts
 * inside the label but runs past its end shares most of its text with the label,
 * and whole-body containment would drop it even when it carries the answer.
 * One label keeps one evidence cluster whose members are all of its V2
 * descendants, so evidence recall stays comparable across chunkings.
 * `exact_chunk_ids` carries every descendant instead, so the V2 exact-id
 * denominator grows: one labelled V1 chunk that packed four sections becomes
 * several labelled V2 chunks. V1 and V2 exact-recall numbers are therefore not
 * interchangeable.
 *
 * Nothing is guessed. A V1 label with no V2 descendant fails the run, and the
 * per-label map records the method and the token coverage so the mapping can be
 * audited line by line.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { sql } from "drizzle-orm";
import { db, pool } from "@repo/database";
import { GoldAnnotationSchema, type GoldAnnotation } from "../dataset/schema";
import {
  EVIDENCE_GOLD_LABEL_SCHEMA_VERSION,
  EVIDENCE_GOLD_SCHEMA_VERSION,
  EVIDENCE_NORMALIZATION_VERSION,
  EvidenceGoldRowSchema,
  evidenceKeyFor,
  indexEvidenceGold,
  labelEvidenceKeyFor,
  type EvidenceGoldRow,
} from "../retrieval/evidence";
import { sha256 } from "../shared/hash";

const GOLD_V1_PATH = "packages/benchmark/data/v1/gold_annotations.jsonl";
const SNAPSHOT_PATH = "packages/benchmark/data/v2/v1-gold-chunks.json";
const GOLD_V1 = resolve(GOLD_V1_PATH);
const SNAPSHOT = resolve(SNAPSHOT_PATH);
const OUTPUT = resolve("packages/benchmark/data/v2/gold_evidence-v2labels.jsonl");
const MAP_OUTPUT = resolve("packages/benchmark/data/v2/gold-v2-chunk-map.jsonl");
const MANIFEST = resolve("packages/benchmark/data/v2/gold_evidence-v2labels.manifest.json");

const SNAPSHOT_SCHEMA = "retrieval-gold-v1-chunks";
const SHINGLE_SIZE = 5;
const SHINGLE_FLOOR = 0.9;
/**
 * A contiguous run this long at a chunk edge is specific enough that a label
 * containing it really overlaps that chunk. 160 characters is roughly 60 tokens,
 * well above the boilerplate phrases a pharmacy label repeats.
 */
const BODY_ANCHOR = 160;
type MatchMethod = "body-substring" | "body-superset" | "body-anchor" | "shingle-fallback";
const METHOD_PRIORITY: readonly MatchMethod[] = [
  "body-substring",
  "body-superset",
  "body-anchor",
  "shingle-fallback",
];

interface SnapshotChunk {
  readonly chunk_id: string;
  readonly artifact_id: string;
  readonly content: string;
  readonly content_hash: string;
  readonly language: string;
  readonly medicine_ids: string[];
}

interface Snapshot {
  readonly schema_version: string;
  readonly source_gold_hash: string;
  readonly corpus_chunks: number;
  readonly corpus_fingerprint: string;
  readonly chunks: SnapshotChunk[];
}

interface V2Chunk {
  readonly chunk_id: string;
  readonly artifact_id: string;
  readonly content: string;
  readonly content_hash: string;
  readonly language: string;
  readonly medicine_ids: string[] | null;
}

export function normalizeText(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

/**
 * Drop the Markdown headings and provenance block above the first body line.
 * The V1 chunker prepends the document title and `> Source:` line to every
 * chunk; the V2 chunker emits the section heading instead. Neither belongs to
 * the passage a gold label points at.
 */
export function bodyText(text: string): string {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let start = 0;
  while (start < lines.length) {
    const line = lines[start]!.trim();
    if (line.startsWith("#") || line.startsWith("> Source:") || line === "") start += 1;
    else break;
  }
  return normalizeText(lines.slice(start).join("\n"));
}

function shingles(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const result = new Set<string>();
  for (let index = 0; index + SHINGLE_SIZE <= tokens.length; index += 1) {
    result.add(tokens.slice(index, index + SHINGLE_SIZE).join(" "));
  }
  return result;
}

function shingleCoverage(haystack: Set<string>, needle: Set<string>): number {
  if (needle.size === 0) return 0;
  let found = 0;
  for (const shingle of needle) if (haystack.has(shingle)) found += 1;
  return found / needle.size;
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
  const snapshotText = await readFile(SNAPSHOT, "utf8");
  const snapshot = JSON.parse(snapshotText) as Snapshot;
  if (snapshot.schema_version !== SNAPSHOT_SCHEMA) {
    throw new Error(`unexpected snapshot schema ${snapshot.schema_version}`);
  }
  const snapshotById = new Map(snapshot.chunks.map((chunk) => [chunk.chunk_id, chunk]));
  const goldIds = [...new Set(gold.flatMap((row) => row.relevant_chunk_ids))].sort();
  const missingFromSnapshot = goldIds.filter((id) => !snapshotById.has(id));
  if (missingFromSnapshot.length > 0) {
    throw new Error(`gold ids missing from the snapshot: ${missingFromSnapshot.join(", ")}`);
  }

  const result = await db.execute(sql`
    SELECT chunk_id, artifact_id, content, content_hash, language, medicine_ids
    FROM retrieval_chunks
  `);
  const corpus = result.rows as unknown as V2Chunk[];
  const corpusById = new Map(corpus.map((chunk) => [chunk.chunk_id, chunk]));
  const byArtifact = new Map<string, V2Chunk[]>();
  for (const chunk of corpus) {
    const list = byArtifact.get(chunk.artifact_id) ?? [];
    list.push(chunk);
    byArtifact.set(chunk.artifact_id, list);
  }
  // Mirrored artifacts hold byte-identical passages. A label's cluster must
  // include the mirror, exactly as the V1 gold does, or a retriever that
  // returned the mirror would score as a miss only on the V2 chunking.
  const byEvidenceText = new Map<string, V2Chunk[]>();
  for (const chunk of corpus) {
    const key = evidenceKeyFor(chunk.content);
    const list = byEvidenceText.get(key) ?? [];
    list.push(chunk);
    byEvidenceText.set(key, list);
  }

  const mapped = new Map<string, string[]>();
  const mapRows: Array<Record<string, unknown>> = [];
  const unresolved: string[] = [];
  let substringMaps = 0;
  let supersetMaps = 0;
  let anchorMaps = 0;
  let shingleMaps = 0;
  let headerMaps = 0;
  const descendantCounts: number[] = [];

  for (const id of goldIds) {
    const source = snapshotById.get(id)!;
    const target = bodyText(source.content);
    const candidates = byArtifact.get(source.artifact_id) ?? [];

    // A V1 label can point at the document header chunk: a title and the
    // provenance line, with no body. `bodyText` strips both, so the passage is
    // empty and no body containment can succeed. The V2 chunker emits the same
    // header chunk, so match it by full normalized text instead of guessing a
    // body chunk.
    if (!target) {
      const full = normalizeText(source.content);
      const headers = candidates
        .filter(
          (candidate) => !bodyText(candidate.content) && normalizeText(candidate.content) === full,
        )
        .map((candidate) => candidate.chunk_id)
        .sort();
      if (headers.length === 0) {
        unresolved.push(id);
        mapRows.push({ v1_chunk_id: id, method: "unresolved-document-header", v2_chunk_ids: [] });
        continue;
      }
      mapped.set(id, headers);
      descendantCounts.push(headers.length);
      headerMaps += 1;
      mapRows.push({
        v1_chunk_id: id,
        artifact_id: source.artifact_id,
        method: "document-header",
        v2_chunk_ids: headers,
        coverage: 1,
      });
      continue;
    }

    const matches: Array<{ chunk: V2Chunk; method: MatchMethod; coverage: number }> = [];
    for (const candidate of candidates) {
      const body = bodyText(candidate.content);
      if (!body) continue;
      if (target.includes(body)) {
        matches.push({ chunk: candidate, method: "body-substring", coverage: 1 });
        continue;
      }
      if (body.includes(target)) {
        matches.push({ chunk: candidate, method: "body-superset", coverage: 1 });
        continue;
      }
      const prefix = body.slice(0, BODY_ANCHOR);
      const suffix = body.slice(-BODY_ANCHOR);
      if ((prefix.length > 0 && target.includes(prefix)) || target.includes(suffix)) {
        matches.push({ chunk: candidate, method: "body-anchor", coverage: 1 });
        continue;
      }
      const coverage = shingleCoverage(shingles(target), shingles(body));
      if (coverage >= SHINGLE_FLOOR) {
        matches.push({ chunk: candidate, method: "shingle-fallback", coverage });
      }
    }
    if (matches.length === 0) {
      unresolved.push(id);
      mapRows.push({ v1_chunk_id: id, method: "unresolved", v2_chunk_ids: [] });
      continue;
    }
    const ids = [...new Set(matches.map((entry) => entry.chunk.chunk_id))].sort();
    const methods = new Set(matches.map((entry) => entry.method));
    const method = METHOD_PRIORITY.find((entry) => methods.has(entry))!;
    mapped.set(id, ids);
    descendantCounts.push(ids.length);
    if (method === "shingle-fallback") shingleMaps += 1;
    else if (method === "body-anchor") anchorMaps += 1;
    else if (method === "body-superset") supersetMaps += 1;
    else substringMaps += 1;
    mapRows.push({
      v1_chunk_id: id,
      artifact_id: source.artifact_id,
      method,
      methods: Object.fromEntries(matches.map((entry) => [entry.chunk.chunk_id, entry.method])),
      v2_chunk_ids: ids,
      coverage: matches.some((entry) => entry.method !== "shingle-fallback")
        ? 1
        : Number(
            Math.max(
              ...matches.map((entry) => (entry.method === "shingle-fallback" ? entry.coverage : 1)),
            ).toFixed(3),
          ),
    });
  }

  if (unresolved.length > 0) {
    throw new Error(
      `${unresolved.length} V1 gold labels have no V2 descendant: ${unresolved.join(", ")}`,
    );
  }

  const rows: EvidenceGoldRow[] = [];
  for (const annotation of gold) {
    const labelIds = [...new Set(annotation.relevant_chunk_ids)].sort();
    const v2Ids = new Set<string>();
    for (const id of labelIds) {
      for (const mappedId of mapped.get(id) ?? []) v2Ids.add(mappedId);
    }

    // One cluster per V1 label. The label is the annotator's unit of evidence;
    // splitting it across its V2 descendants would divide a single hit by the
    // number of pieces the new chunker produced and make V1 and V2 evidence
    // recall incomparable. `exact_chunk_ids` still carries every descendant, so
    // exact-id recall measures V2's own granularity.
    const clusters = labelIds.map((labelId) => {
      const descendants = [...new Set(mapped.get(labelId) ?? [])].sort();
      if (descendants.length === 0) {
        throw new Error(`label ${labelId} has no V2 descendant`);
      }
      const members = new Set<string>();
      for (const chunkId of descendants) {
        const seed = corpusById.get(chunkId);
        if (!seed) throw new Error(`mapped chunk ${chunkId} is missing from the V2 index`);
        for (const candidate of byEvidenceText.get(evidenceKeyFor(seed.content)) ?? []) {
          if (
            candidate.artifact_id === seed.artifact_id ||
            (seed.medicine_ids ?? []).some((medicine) =>
              (candidate.medicine_ids ?? []).includes(medicine),
            )
          ) {
            members.add(candidate.chunk_id);
          }
        }
      }
      const chunkIds = [...members].sort();
      return {
        evidence_key: labelEvidenceKeyFor(labelId),
        chunk_ids: chunkIds,
        artifact_ids: [
          ...new Set(chunkIds.map((chunkId) => corpusById.get(chunkId)!.artifact_id)),
        ].sort(),
      };
    });
    if (clusters.length === 0) {
      throw new Error(`question ${annotation.question_id} has no evidence cluster after the remap`);
    }

    const row = {
      schema_version: EVIDENCE_GOLD_SCHEMA_VERSION,
      question_id: annotation.question_id,
      exact_chunk_ids: [...v2Ids].sort(),
      evidence: clusters.sort((left, right) => left.evidence_key.localeCompare(right.evidence_key)),
    };
    rows.push(EvidenceGoldRowSchema.parse(row));
  }

  // The report loads this file with `indexEvidenceGold`. Fail here, not after a
  // trace run, if two labels claim the same V2 mirror chunk.
  indexEvidenceGold(rows);

  const goldText = await readFile(GOLD_V1, "utf8");
  const keysByChunk = new Map<string, Set<string>>();
  for (const row of rows) {
    for (const cluster of row.evidence) {
      for (const chunkId of cluster.chunk_ids) {
        const keys = keysByChunk.get(chunkId) ?? new Set<string>();
        keys.add(cluster.evidence_key);
        keysByChunk.set(chunkId, keys);
      }
    }
  }
  const corpusFingerprint = sha256(
    corpus
      .map((chunk) => `${chunk.chunk_id}\u0000${chunk.content_hash}`)
      .sort()
      .join("\n"),
  );
  const output = rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
  const summary = {
    schemaVersion: EVIDENCE_GOLD_SCHEMA_VERSION,
    construction: EVIDENCE_GOLD_LABEL_SCHEMA_VERSION,
    normalization: EVIDENCE_NORMALIZATION_VERSION,
    comparableGold: "packages/benchmark/data/v2/gold_evidence.jsonl",
    sourceGold: GOLD_V1_PATH,
    sourceGoldHash: sha256(goldText),
    snapshot: SNAPSHOT_PATH,
    snapshotHash: sha256(snapshotText),
    snapshotCorpusFingerprint: snapshot.corpus_fingerprint,
    corpusChunks: corpus.length,
    corpusFingerprint,
    questions: rows.length,
    v1Labels: goldIds.length,
    mappedLabels: mapped.size,
    substringMaps,
    supersetMaps,
    anchorMaps,
    shingleMaps,
    headerMaps,
    descendants: {
      min: Math.min(...descendantCounts),
      mean: Number(
        (
          descendantCounts.reduce((total, value) => total + value, 0) / descendantCounts.length
        ).toFixed(2),
      ),
      max: Math.max(...descendantCounts),
    },
    v2ExactIds: rows.reduce((total, row) => total + row.exact_chunk_ids.length, 0),
    evidenceClusters: rows.reduce((total, row) => total + row.evidence.length, 0),
    evidenceMembers: [...keysByChunk.values()].reduce((total, keys) => total + keys.size, 0),
    multiLabelChunks: [...keysByChunk.values()].filter((keys) => keys.size > 1).length,
    outputHash: sha256(output),
  };

  if (dryRun) {
    console.log(JSON.stringify({ ok: true, dryRun: true, ...summary }, null, 2));
    return;
  }

  await mkdir(dirname(OUTPUT), { recursive: true });
  await writeFile(OUTPUT, output, "utf8");
  await writeFile(MAP_OUTPUT, `${mapRows.map((row) => JSON.stringify(row)).join("\n")}\n`, "utf8");
  await writeFile(
    MANIFEST,
    `${JSON.stringify(
      {
        ...summary,
        generatedAt: new Date().toISOString(),
        method:
          "A V2 chunk inherits a V1 label when its heading-stripped body is contained in the labelled passage, when the labelled passage is contained in the body, when the body's first or last 160 characters occur in the labelled passage, when at least 90% of its 5-token shingles occur there, or - for a header-only label - when its full normalized text is the same document header. The edge anchor catches the part that straddles a label boundary. Unresolved labels fail the run.",
        note: "One evidence cluster per V1 label, with every V2 descendant as a member, so a hit on any piece counts as the one labelled passage. V2 exact-id denominators are larger than V1 because a packed V1 label fans out; compare V1 and V2 at the evidence level, not exact-id recall.",
        evidenceUnits: "v1-label",
      },
      null,
      2,
    )}\n`,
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
