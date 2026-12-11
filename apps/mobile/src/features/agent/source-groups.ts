import type { AgentEvidenceDocument } from "@repo/contracts";

/** One source document's action group, keyed by the first passage that carries it. */
export interface SourceDocumentGroup {
  readonly chunkId: string;
  readonly sourceUrl: string | null;
}

/**
 * One action group per source document, reachable from every passage.
 *
 * Retrieval returns several passages from the same document, so document-level
 * actions are grouped by the artifact prefix of the chunk id: the first passage
 * carries the external link and the download, and a later passage still
 * supplies the external URL when the first one had none. Every passage maps to
 * its group so a passage-level action (open the viewer here) is available on
 * every row, not only the first.
 */
export function documentActionGroups(
  documents: readonly AgentEvidenceDocument[],
): ReadonlyMap<string, SourceDocumentGroup> {
  const byArtifact = new Map<string, SourceDocumentGroup>();
  for (const document of documents) {
    const artifactId = document.chunkId.split("#")[0] || document.chunkId;
    // Only a web URL is offered; any other scheme would be an inert control.
    const sourceUrl =
      document.sourceUrl && /^https?:\/\//i.test(document.sourceUrl) ? document.sourceUrl : null;
    const existing = byArtifact.get(artifactId);
    if (!existing) {
      byArtifact.set(artifactId, { chunkId: document.chunkId, sourceUrl });
    } else if (!existing.sourceUrl && sourceUrl) {
      byArtifact.set(artifactId, { chunkId: existing.chunkId, sourceUrl });
    }
  }
  const byChunk = new Map<string, SourceDocumentGroup>();
  for (const document of documents) {
    const group = byArtifact.get(document.chunkId.split("#")[0] || document.chunkId);
    if (group) byChunk.set(document.chunkId, group);
  }
  return byChunk;
}
