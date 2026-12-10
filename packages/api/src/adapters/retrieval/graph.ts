import type {
  GraphRetrievalInput,
  GraphRetrievalOutcome,
  GraphRetrievalPort,
} from "@repo/services/retrieval";
import type { Neo4jClient } from "./neo4j-http";
import {
  bridgeGraphAnchors,
  bridgeGraphEvidence,
  mergeGraphCandidates,
  postgresGraphChunkSource,
  type GraphChunkSource,
} from "./graph-bridge";
import { readPublishedGraph, graphMatchTerms, type GraphEvidenceLimits } from "./graph-evidence";

/**
 * Neo4j retrieval arm.
 *
 * Two bridges run over the same published-entity read:
 *
 * - evidence: exact document quotes attached to an entity, joined back to the
 *   chunk that contains the quote;
 * - anchors: the dossier ids a brand, substance or class entity resolved to,
 *   joined to the chunks of those dossiers.
 *
 * The evidence bridge is precise and serves extracted mentions. The anchor
 * bridge is what makes the registry graph useful: a query for a brand the
 * corpus never spells out still reaches the right medicine dossier. The
 * service owns the fallback: any failure here is caught there and the hybrid
 * result is returned. This adapter does not cache or persist anything.
 */

export interface GraphRetrievalOptions {
  readonly client: Neo4jClient;
  readonly model: string;
  /** Injectable for tests; production uses the Postgres bridge. */
  readonly chunks?: GraphChunkSource;
  readonly limits?: Partial<GraphEvidenceLimits>;
  readonly candidateLimit?: number;
  readonly chunkLimit?: number;
}

const DEFAULT_CANDIDATE_LIMIT = 30;
const DEFAULT_CHUNK_LIMIT = 200;

export function createNeo4jGraphRetrieval(options: GraphRetrievalOptions): GraphRetrievalPort {
  const source = options.chunks ?? postgresGraphChunkSource;
  const candidateLimit = Math.max(1, options.candidateLimit ?? DEFAULT_CANDIDATE_LIMIT);
  const chunkLimit = Math.max(candidateLimit, options.chunkLimit ?? DEFAULT_CHUNK_LIMIT);

  return {
    async search(input: GraphRetrievalInput): Promise<GraphRetrievalOutcome> {
      const terms = graphMatchTerms(input.terms);
      const graph = await readPublishedGraph(options.client, { terms }, options.limits);
      if (graph.evidence.length === 0 && graph.anchors.length === 0) {
        return { candidates: [], buildId: graph.buildId };
      }

      const artifactIds = [...new Set(graph.evidence.map((entry) => entry.artifactId))];
      const quotes = [...new Set(graph.evidence.map((entry) => entry.quote))];
      const medicineIds = [...new Set(graph.anchors.flatMap((anchor) => anchor.medicineIds))];

      const [evidenceRows, anchorRows] = await Promise.all([
        graph.evidence.length > 0
          ? source.loadChunks({
              artifactIds,
              quotes,
              filter: input.filter,
              model: options.model,
              limit: chunkLimit,
            })
          : Promise.resolve([]),
        graph.anchors.length > 0 && source.loadChunksByMedicineIds
          ? source.loadChunksByMedicineIds({
              medicineIds,
              terms,
              filter: input.filter,
              model: options.model,
              limit: chunkLimit,
            })
          : Promise.resolve([]),
      ]);

      const limit = Math.min(input.limit, candidateLimit);
      return {
        candidates: mergeGraphCandidates(
          [
            bridgeGraphEvidence(graph.evidence, evidenceRows, limit),
            bridgeGraphAnchors(graph.anchors, anchorRows, limit),
          ],
          limit,
        ),
        buildId: graph.buildId,
      };
    },
  };
}
