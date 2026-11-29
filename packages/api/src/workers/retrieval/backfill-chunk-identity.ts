/**
 * Backfill the content-addressed chunk identity onto an existing index.
 *
 * The chunker now emits `chunkUid` (document identity + section anchor + raw
 * content hash) beside the legacy positional `chunkId`. Existing rows predate
 * that field, so this worker recomputes it from the stored row and the parent
 * document. It is idempotent: a second run reports zero changes.
 *
 *   bun run retrieval:identity:backfill --dry-run
 *   bun run retrieval:identity:backfill
 *
 * The legacy id is never rewritten. A legacy id that is reused by two different
 * chunk identities is reported, not guessed: the map keeps the current row and
 * the audit reports the collision.
 */
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "@repo/database";
import { retrievalChunkIdMap, retrievalChunks } from "@repo/database/retrieval";
import { chunkUidFor } from "@repo/modules/retrieval";

interface ChunkRow {
  readonly [key: string]: unknown;
  readonly chunk_id: string;
  readonly artifact_id: string;
  readonly section_path: string;
  readonly content: string;
  readonly chunk_uid: string | null;
  readonly document_uid: string | null;
  readonly document_id: string;
  readonly part_id: string | null;
  readonly source_id: string;
  readonly content_sha256: string;
}

interface PlannedUpdate {
  readonly chunkId: string;
  readonly chunkUid: string;
  readonly documentUid: string;
  readonly artifactId: string;
  readonly previousChunkUid: string | null;
}

const LEGACY_ID = /#([a-z][a-z0-9_]*)-(\d+)#(\d+)$/;

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function legacyOrder(chunkId: string): [number, number, string] {
  const match = LEGACY_ID.exec(chunkId);
  return match
    ? [Number(match[2]), Number(match[3]), chunkId]
    : [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, chunkId];
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes("--dry-run");
  const rows = await db.execute<ChunkRow>(sql`
    SELECT
      c.chunk_id,
      c.artifact_id,
      c.section_path,
      c.content,
      c.chunk_uid,
      c.document_uid,
      d.document_id,
      d.part_id,
      d.source_id,
      d.content_sha256
    FROM retrieval_chunks c
    JOIN retrieval_documents d ON d.artifact_id = c.artifact_id
    ORDER BY c.artifact_id, c.chunk_id
  `);

  const duplicates = new Map<string, number>();
  const planned: PlannedUpdate[] = [];

  for (const row of rows.rows) {
    const documentUid = sha256(
      [
        "document-uid-v1",
        row.source_id,
        row.document_id,
        row.part_id ?? "",
        row.content_sha256,
      ].join("\u0000"),
    );
    const baseUid = chunkUidFor(documentUid, row.section_path, row.content);
    const duplicateKey = `${documentUid}\u0000${row.section_path}\u0000${sha256(row.content)}`;
    const duplicateIndex = duplicates.get(duplicateKey) ?? 0;
    duplicates.set(duplicateKey, duplicateIndex + 1);
    planned.push({
      chunkId: row.chunk_id,
      chunkUid: duplicateIndex === 0 ? baseUid : `${baseUid}-${duplicateIndex}`,
      documentUid,
      artifactId: row.artifact_id,
      previousChunkUid: row.chunk_uid || null,
    });
  }

  // Deterministic duplicate suffixing: legacy ids encode occurrence/ordinal,
  // so sort by that pair rather than by the hex digest.
  planned.sort((left, right) => {
    if (left.artifactId !== right.artifactId)
      return left.artifactId.localeCompare(right.artifactId);
    const [lo, lo2, lid] = legacyOrder(left.chunkId);
    const [ro, ro2, rid] = legacyOrder(right.chunkId);
    return lo - ro || lo2 - ro2 || lid.localeCompare(rid);
  });

  // Recompute duplicate suffixes after sorting so the order matches the
  // chunker's emission order.
  const seen = new Map<string, number>();
  const ordered: PlannedUpdate[] = planned.map((entry) => {
    const base = entry.chunkUid.replace(/-\d+$/, "");
    const index = seen.get(base) ?? 0;
    seen.set(base, index + 1);
    return { ...entry, chunkUid: index === 0 ? base : `${base}-${index}` };
  });

  const changed = ordered.filter((entry) => entry.previousChunkUid !== entry.chunkUid);
  const uidOwners = new Map<string, string>();
  const uidCollisions: string[] = [];
  for (const entry of ordered) {
    const owner = uidOwners.get(entry.chunkUid);
    if (owner && owner !== entry.chunkId)
      uidCollisions.push(`${entry.chunkUid}: ${owner} / ${entry.chunkId}`);
    uidOwners.set(entry.chunkUid, entry.chunkId);
  }

  const reusedLegacyIds = new Map<string, Set<string>>();
  for (const entry of ordered) {
    const set = reusedLegacyIds.get(entry.chunkId) ?? new Set<string>();
    set.add(entry.chunkUid);
    reusedLegacyIds.set(entry.chunkId, set);
  }
  const ambiguous = [...reusedLegacyIds.entries()].filter(([, uids]) => uids.size > 1);

  const summary = {
    chunks: ordered.length,
    changed: changed.length,
    alreadyCurrent: ordered.length - changed.length,
    uidCollisions: uidCollisions.length,
    ambiguousLegacyIds: ambiguous.length,
    duplicateSuffixes: ordered.filter((entry) => /-\d+$/.test(entry.chunkUid)).length,
  };

  if (dryRun) {
    console.log(JSON.stringify({ ok: true, dryRun: true, ...summary }, null, 2));
    return;
  }

  await db.transaction(async (tx) => {
    for (const batch of batches(changed, 200)) {
      for (const entry of batch) {
        await tx
          .update(retrievalChunks)
          .set({
            chunkUid: entry.chunkUid,
            documentUid: entry.documentUid,
            legacyChunkId: entry.chunkId,
            identityVersion: "chunk-identity-v1",
          })
          .where(eq(retrievalChunks.chunkId, entry.chunkId));
      }
    }

    for (const batch of batches(ordered, 500)) {
      await tx
        .insert(retrievalChunkIdMap)
        .values(
          batch.map((entry) => ({
            legacyChunkId: entry.chunkId,
            chunkUid: entry.chunkUid,
            documentUid: entry.documentUid,
            artifactId: entry.artifactId,
            status: "current",
            mappedAt: new Date(),
          })),
        )
        .onConflictDoUpdate({
          target: retrievalChunkIdMap.legacyChunkId,
          set: {
            chunkUid: sql`excluded.chunk_uid`,
            documentUid: sql`excluded.document_uid`,
            artifactId: sql`excluded.artifact_id`,
            status: sql`excluded.status`,
            mappedAt: sql`excluded.mapped_at`,
          },
        });
    }
  });

  console.log(
    JSON.stringify(
      {
        ok: true,
        dryRun: false,
        ...summary,
        ambiguousExamples: ambiguous.slice(0, 10).map(([id, uids]) => ({
          legacyChunkId: id,
          chunkUids: [...uids],
        })),
      },
      null,
      2,
    ),
  );
}

function batches<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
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
