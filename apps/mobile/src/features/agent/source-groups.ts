import type { AgentEvidenceDocument } from "@repo/contracts";

/** One source document's action group, keyed by the first passage that carries it. */
export interface SourceDocumentGroup {
  readonly chunkId: string;
  readonly sourceUrl: string | null;
}

/**
 * One action group per source document.
 *
 * Retrieval returns several passages from the same document, so document-level
 * actions are grouped by the artifact prefix of the chunk id: the first passage
 * carries them, and a later passage still supplies the external URL when the
 * first one had none.
 */
export function documentActionGroups(
  documents: readonly AgentEvidenceDocument[],
): ReadonlyMap<string, SourceDocumentGroup> {
  const byArtifact = new Map<string, { chunkId: string; sourceUrl: string | null }>();
  for (const document of documents) {
    const artifactId = document.chunkId.split("#")[0] || document.chunkId;
    // Only a web URL is offered; any other scheme would be an inert control.
    const sourceUrl =
      document.sourceUrl && /^https?:\/\//i.test(document.sourceUrl) ? document.sourceUrl : null;
    const existing = byArtifact.get(artifactId);
    if (!existing) {
      byArtifact.set(artifactId, { chunkId: document.chunkId, sourceUrl });
    } else if (!existing.sourceUrl && sourceUrl) {
      existing.sourceUrl = sourceUrl;
    }
  }
  const byChunk = new Map<string, SourceDocumentGroup>();
  for (const group of byArtifact.values()) byChunk.set(group.chunkId, group);
  return byChunk;
}
