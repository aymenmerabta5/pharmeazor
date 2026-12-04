import "server-only";

import { createGroqReasoningClient } from "../adapters/reasoning/groq";
import { createNeo4jReasoningEvidenceReader } from "../adapters/reasoning/graph-bundle";
import { HttpNeo4jClient, neo4jConfigFromEnv } from "../adapters/retrieval/neo4j-http";
import type { ReasoningEvidencePort } from "@repo/modules/retrieval";
import { createReasoningService, type ReasoningService } from "../reasoning/service";

/**
 * Server composition root for graph reasoning.
 *
 * A missing graph or missing Groq key is not an exception: the service returns
 * a validated fallback that says which dependency is unavailable. Nothing here
 * reads a secret into a response or a log line.
 */

function positiveInteger(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function createReasoningServiceFromEnv(): ReasoningService {
  const warn = (message: string): void => console.warn(`[reasoning] ${message}`);
  const graphEnabled = process.env.RETRIEVAL_GRAPH_ENABLED?.trim().toLowerCase() !== "false";
  let evidence: ReasoningEvidencePort | null = null;
  if (graphEnabled) {
    const config = neo4jConfigFromEnv();
    if (config) {
      try {
        evidence = createNeo4jReasoningEvidenceReader({
          client: new HttpNeo4jClient({
            ...config,
            timeoutMs: positiveInteger(process.env.REASONING_GRAPH_TIMEOUT_MS, 3_000),
          }),
          warn,
        });
      } catch {
        warn("knowledge graph client configuration is invalid");
      }
    } else {
      warn("knowledge graph is not configured");
    }
  }

  const apiKey = process.env.GROQ_API_KEY?.trim();
  const model =
    apiKey && !apiKey.startsWith("REPLACE_WITH") ? createGroqReasoningClient({ apiKey }) : null;
  if (!model) warn("GROQ_API_KEY is not configured");

  return createReasoningService({
    evidence,
    model,
    warn,
    timeoutMs: positiveInteger(process.env.REASONING_TIMEOUT_MS, 20_000),
  });
}
