import "server-only";

import { readFileSync } from "node:fs";

import { GRAPH_EDGE_TYPES, type GraphEdgeType } from "@repo/modules/retrieval";
import { RetrievalError } from "@repo/services/retrieval";
import {
  GROQ_REASONING_MODEL,
  OPENROUTER_REASONING_MODEL,
  OPENROUTER_REASONING_MODEL_ALTERNATIVE,
  createGroqReasoningClient,
  createOpenRouterReasoningClient,
  type ReasoningModelPort,
} from "../adapters/reasoning/groq";
import { createNeo4jReasoningEvidenceReader } from "../adapters/reasoning/graph-bundle";
import { graphEnabled } from "../adapters/retrieval/config";
import { HttpNeo4jClient, neo4jConfigFromEnv } from "../adapters/retrieval/neo4j-http";
import type { ReasoningEvidencePort } from "@repo/modules/retrieval";
import { createReasoningService, type ReasoningService } from "../reasoning/service";
import type { GraphReasoningBuildContext } from "../adapters/retrieval/graph-reasoning";

/**
 * Server composition root for graph reasoning.
 *
 * A graph that is not enabled or a missing provider key is not an exception:
 * the service returns a validated fallback that says which dependency is
 * unavailable. The reasoning model follows the selected agent provider
 * (`AGENT_MODEL_PROVIDER`, default `openrouter` with the pinned free model);
 * a non-allowlisted `AGENT_MODEL_ID` disables the model with a warning
 * instead of calling an unapproved endpoint. An explicitly enabled graph
 * without a real Neo4j target is a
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

// Sync obligation: keep pinned model ids in parity across every allowlist site; guarded by apps/harness/tests/model-allowlist-parity.test.ts.
/**
 * Builds the reasoning model for the selected agent provider, or `null` when
 * its key is missing/placeholder or the configured model is not allowlisted
 * for that provider. `null` keeps the service on its deterministic fallback.
 */
function reasoningModelFromEnv(
  env: NodeJS.ProcessEnv,
  warn: (message: string) => void,
): ReasoningModelPort | null {
  const provider = env.AGENT_MODEL_PROVIDER?.trim().toLowerCase() || "openrouter";
  const configuredModel = env.AGENT_MODEL_ID?.trim() || undefined;

  if (provider === "groq") {
    const model = configuredModel ?? GROQ_REASONING_MODEL;
    if (model !== GROQ_REASONING_MODEL) {
      warn("AGENT_MODEL_ID is not allowlisted for AGENT_MODEL_PROVIDER=groq reasoning");
      return null;
    }
    const apiKey = env.GROQ_API_KEY?.trim();
    if (!apiKey || apiKey.startsWith("REPLACE_WITH")) {
      warn("GROQ_API_KEY is not configured");
      return null;
    }
    return createGroqReasoningClient({ apiKey });
  }

  if (provider !== "openrouter") {
    warn("AGENT_MODEL_PROVIDER is not groq or openrouter; reasoning model disabled");
    return null;
  }
  const model = configuredModel ?? OPENROUTER_REASONING_MODEL;
  if (model !== OPENROUTER_REASONING_MODEL && model !== OPENROUTER_REASONING_MODEL_ALTERNATIVE) {
    warn("AGENT_MODEL_ID is not allowlisted for AGENT_MODEL_PROVIDER=openrouter reasoning");
    return null;
  }
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey || apiKey.startsWith("REPLACE_WITH")) {
    warn("OPENROUTER_API_KEY is not configured");
    return null;
  }
  const baseUrl = (env.OPENROUTER_BASE_URL?.trim() || "https://openrouter.ai/api/v1").replace(
    /\/+$/,
    "",
  );
  return createOpenRouterReasoningClient({
    apiKey,
    model,
    endpoint: `${baseUrl}/chat/completions`,
  });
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

  const model = reasoningModelFromEnv(env, warn);

  return createReasoningService({
    evidence,
    model,
    warn,
    timeoutMs: positiveInteger(env.REASONING_TIMEOUT_MS, 20_000),
  });
}
