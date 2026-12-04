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

export interface GraphReasoningRuntime {
  readonly resolver: GraphEntityResolver;
  readonly pathReader: GraphPathReader;
}

/** Create the adapter pair from the configured Neo4j target. */
export function createGraphReasoningRuntimeFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): GraphReasoningRuntime {
  const client = neo4jClientFromEnv(env);
  return {
    resolver: createNeo4jGraphEntityResolver(client),
    pathReader: createNeo4jGraphPathReader(client),
  };
}

/** Create a live bundle reader with the graph build identity supplied by the caller. */
export function createGraphReasoningBundleReaderFromEnv(
  build: GraphReasoningBuildContext,
  env: Readonly<Record<string, string | undefined>> = process.env,
): GraphReasoningBundleReader {
  return createNeo4jGraphReasoningBundleReader(neo4jClientFromEnv(env), { build });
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
