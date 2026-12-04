import "server-only";

import { db } from "@repo/database";
import { sql } from "drizzle-orm";

import { textArray } from "../retrieval/sql";

/**
 * Source URL lookup for the reasoning bundle.
 *
 * A graph `Source` node carries an authority level but no URL. The URLs are in
 * the retrieval document register, so they are read there and attached to the
 * bundle's allowlist. The model may only cite URLs that came from this trusted
 * read; it never supplies one that the bundle does not already contain.
 */

export interface SourceUrlReader {
  load(sourceIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>>;
}

const MAX_SOURCE_IDS = 40;

export const postgresSourceUrlReader: SourceUrlReader = {
  async load(sourceIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
    const ids = [...new Set(sourceIds.filter(Boolean))].slice(0, MAX_SOURCE_IDS);
    if (ids.length === 0) return new Map();
    const result = await db.execute<{ source_id: string; source_urls: string[] }>(sql`
      SELECT DISTINCT source_id, source_urls
      FROM retrieval_documents
      WHERE source_id = ANY(${textArray(ids)})
    `);
    const bySource = new Map<string, string[]>();
    for (const row of result.rows) {
      if (typeof row.source_id !== "string" || !Array.isArray(row.source_urls)) continue;
      const bucket = bySource.get(row.source_id) ?? [];
      for (const url of row.source_urls) {
        if (typeof url === "string" && url.trim()) bucket.push(url);
      }
      bySource.set(row.source_id, bucket);
    }
    return new Map(
      [...bySource.entries()].map(([sourceId, urls]) => [sourceId, [...new Set(urls)].slice(0, 8)]),
    );
  },
};
