import "server-only";

import { readFileSync } from "node:fs";

import { GRAPH_EDGE_TYPES, type GraphEdgeType } from "@repo/modules/retrieval";
import { RetrievalError } from "@repo/services/retrieval";
import { createGroqReasoningClient } from "../adapters/reasoning/groq";
import { createNeo4jReasoningEvidenceReader } from "../adapters/reasoning/graph-bundle";
import { graphEnabled } from "../adapters/retrieval/config";
import { HttpNeo4jClient, neo4jConfigFromEnv } from "../adapters/retrieval/neo4j-http";
import type { ReasoningEvidencePort } from "@repo/modules/retrieval";
import { createReasoningService, type ReasoningService } from "../reasoning/service";
import type { GraphReasoningBuildContext } from "../adapters/retrieval/graph-reasoning";

/**
 * Server composition root for graph reasoning.
 *
 * A graph that is not enabled or a missing Groq key is not an exception: the
 * service returns a validated fallback that says which dependency is
 * unavailable. An explicitly enabled graph without a real Neo4j target is a
 * configuration error, matching the retrieval adapter's fail-closed switch.
 * Nothing here reads a secret into a response or a log line.
 */

function positiveInteger(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * Load the independent registry manifest when the operator provides one.
 * Without it the deterministic conclusion stays unavailable; the service keeps
 * the explicit evidence-only fallback rather than inventing build identity.
 */
function conclusionBuildFromEnv(
  warn: (message: string) => void,
  env: NodeJS.ProcessEnv,
): GraphReasoningBuildContext | null {
  const path = env.RETRIEVAL_GRAPH_MANIFEST?.trim();
  if (!path) return null;
  try {
    const manifest = record(JSON.parse(readFileSync(path, "utf8")));
    const buildId = manifest?.buildId;
    const artifactSha256 = manifest?.artifactSha256;
    const counts = record(manifest?.counts);
    const edgeCounts = record(counts?.edges);
    if (
      typeof buildId !== "string" ||
      !buildId.trim() ||
      typeof artifactSha256 !== "string" ||
      !/^[a-f0-9]{64}$/u.test(artifactSha256) ||
      !edgeCounts
    ) {
      warn("RETRIEVAL_GRAPH_MANIFEST does not carry a valid build identity");
      return null;
    }
    const countsByType: Partial<Record<GraphEdgeType, number>> = {};
    for (const type of GRAPH_EDGE_TYPES) {
      const value = edgeCounts[type];
      if (typeof value === "number" && Number.isInteger(value) && value >= 0) {
        countsByType[type] = value;
      }
    }
    return { buildId: buildId.trim(), artifactSha256, edgeCounts: countsByType };
  } catch {
    warn("RETRIEVAL_GRAPH_MANIFEST could not be read");
    return null;
  }
}

export function createReasoningServiceFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ReasoningService {
  const warn = (message: string): void => console.warn(`[reasoning] ${message}`);
  let evidence: ReasoningEvidencePort | null = null;
  if (graphEnabled(env)) {
    const config = neo4jConfigFromEnv(env);
    if (!config) {
      throw new RetrievalError(
        "RETRIEVAL_NOT_CONFIGURED",
        "Graph reasoning is enabled but NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD are not all set to real values; set RETRIEVAL_GRAPH_ENABLED=false to disable graph reasoning",
      );
    }
    if (!/^https?:\/\//i.test(config.url)) {
      throw new RetrievalError("RETRIEVAL_NOT_CONFIGURED", "NEO4J_HTTP_URL must be an http(s) URL");
    }
    evidence = createNeo4jReasoningEvidenceReader({
      client: new HttpNeo4jClient({
        ...config,
        timeoutMs: positiveInteger(env.REASONING_GRAPH_TIMEOUT_MS, 3_000),
      }),
      warn,
      conclusionBuild: conclusionBuildFromEnv(warn, env),
    });
  }

  const apiKey = env.GROQ_API_KEY?.trim();
  const model =
    apiKey && !apiKey.startsWith("REPLACE_WITH") ? createGroqReasoningClient({ apiKey }) : null;
  if (!model) warn("GROQ_API_KEY is not configured");

  return createReasoningService({
    evidence,
    model,
    warn,
    timeoutMs: positiveInteger(env.REASONING_TIMEOUT_MS, 20_000),
  });
}
