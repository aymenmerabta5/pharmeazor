/**
 * Public composition for the read-only graph reasoning adapter.
 *
 * Provider and Neo4j details stay here; callers receive the resolver, path
 * reader and optional live bundle reader without handling credentials.
 */
import {
  createNeo4jGraphEntityResolver,
  createNeo4jGraphPathReader,
  createNeo4jGraphReasoningBundleReader,
  type GraphEntityResolver,
  type GraphPathReader,
  type GraphReasoningBundleReader,
  type GraphReasoningBuildContext,
} from "../adapters/retrieval/graph-reasoning";
import { HttpNeo4jClient, neo4jConfigFromEnv } from "../adapters/retrieval/neo4j-http";

export {
  DEFAULT_ENTITY_CANDIDATE_LIMIT,
  DEFAULT_PATH_LIMIT,
  GraphReasoningBundleError,
  GraphReasoningDepthError,
  GraphReasoningPatternError,
  MAX_BUNDLE_HOPS,
  MAX_ENTITY_CANDIDATE_LIMIT,
  MAX_PATH_LIMIT,
  assembleGraphReasoningEvidenceBundle,
  createNeo4jGraphEntityResolver,
  createNeo4jGraphPathReader,
  createNeo4jGraphReasoningBundleReader,
} from "../adapters/retrieval/graph-reasoning";
export type {
  GraphEntityCandidate,
  GraphEntityMatchBasis,
  GraphEntityResolutionRequest,
  GraphEntityResolutionResult,
  GraphEntityResolver,
  GraphPathDirection,
  GraphPathReadRequest,
  GraphPathReadResult,
  GraphPathReader,
  GraphReasoningBundleAssemblerInput,
  GraphReasoningBundleReadRequest,
  GraphReasoningBundleReadResult,
  GraphReasoningBundleReader,
  GraphReasoningBuildContext,
  GraphReasoningClaimRequest,
  GraphReasoningEdgeReference,
  GraphReasoningEvidenceBundle,
  GraphReasoningEvidenceItem,
  GraphReasoningPathDiagnostics,
  GraphPathProvenance,
} from "../adapters/retrieval/graph-reasoning";

/** Create a live bundle reader with the graph build identity supplied by the caller. */
export function createGraphReasoningBundleReaderFromEnv(
  build: GraphReasoningBuildContext,
  env: Readonly<Record<string, string | undefined>> = process.env,
): GraphReasoningBundleReader {
  return createNeo4jGraphReasoningBundleReader(neo4jClientFromEnv(env), { build });
}

/**
 * Create the read-only resolver and path reader from the environment.
 *
 * Callers that only need entity resolution or path reads do not have to handle
 * Neo4j credentials; the provider detail stays in this composition.
 */
export function createGraphReasoningAdaptersFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): {
  readonly resolver: GraphEntityResolver;
  readonly pathReader: GraphPathReader;
} {
  const client = neo4jClientFromEnv(env);
  return {
    resolver: createNeo4jGraphEntityResolver(client),
    pathReader: createNeo4jGraphPathReader(client),
  };
}

function neo4jClientFromEnv(env: Readonly<Record<string, string | undefined>>): HttpNeo4jClient {
  const config = neo4jConfigFromEnv(env);
  if (!config) {
    throw new Error(
      "Graph reasoning requires NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD with real values",
    );
  }
  return new HttpNeo4jClient({ ...config, timeoutMs: 10_000, maxRetries: 1 });
}
