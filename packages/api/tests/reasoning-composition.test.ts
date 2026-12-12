import { describe, expect, it } from "bun:test";

import { isRetrievalError, type RetrievalError } from "@repo/services/retrieval";

import { createReasoningServiceFromEnv } from "../src/composition/reasoning";

/**
 * The reasoning composition follows the retrieval adapter's graph switch:
 * `false` disables, an unset flag enables only with a real URL plus user and
 * password (otherwise the arm stays disabled), and an explicit `true` fails
 * closed instead of silently serving no graph evidence.
 */

const NEO4J_ENV: Record<string, string | undefined> = {
  NEO4J_HTTP_URL: "http://localhost:7475",
  NEO4J_USER: "neo4j",
  NEO4J_PASSWORD: "strong-password",
};

function expectNotConfigured(run: () => unknown): RetrievalError {
  try {
    run();
  } catch (error) {
    if (!isRetrievalError(error)) throw error;
    expect(error.code).toBe("RETRIEVAL_NOT_CONFIGURED");
    return error;
  }
  throw new Error("expected the reasoning composition to fail closed");
}

async function fallbackReason(env: Record<string, string | undefined>): Promise<string | null> {
  const service = createReasoningServiceFromEnv(env);
  const result = await service.answer({ question: "metformin", principalId: "test-principal" });
  return result.fallbackReason;
}

describe("reasoning composition graph configuration", () => {
  it("fails closed when the graph is explicitly enabled without Neo4j credentials", () => {
    expectNotConfigured(() => createReasoningServiceFromEnv({ RETRIEVAL_GRAPH_ENABLED: "true" }));
    expectNotConfigured(() =>
      createReasoningServiceFromEnv({
        RETRIEVAL_GRAPH_ENABLED: "true",
        NEO4J_HTTP_URL: "http://localhost:7475",
      }),
    );
    expectNotConfigured(() =>
      createReasoningServiceFromEnv({
        RETRIEVAL_GRAPH_ENABLED: "true",
        NEO4J_HTTP_URL: "http://localhost:7475",
        NEO4J_USER: "neo4j",
      }),
    );
  });

  it("fails closed when the graph is explicitly enabled with placeholder credentials", () => {
    expectNotConfigured(() =>
      createReasoningServiceFromEnv({
        RETRIEVAL_GRAPH_ENABLED: "true",
        ...NEO4J_ENV,
        NEO4J_HTTP_URL: "REPLACE_WITH_NEO4J_HTTP_URL",
      }),
    );
    expectNotConfigured(() =>
      createReasoningServiceFromEnv({
        RETRIEVAL_GRAPH_ENABLED: "true",
        ...NEO4J_ENV,
        NEO4J_PASSWORD: "REPLACE_WITH_A_STRONG_NEO4J_PASSWORD",
      }),
    );
  });

  it("keeps graph reasoning disabled when the flag is unset and no URL is configured", async () => {
    expect(await fallbackReason({})).toBe("graph_unavailable");
  });

  it("ignores a placeholder URL when the flag is unset", async () => {
    expect(
      await fallbackReason({
        NEO4J_HTTP_URL: "REPLACE_WITH_NEO4J_HTTP_URL",
        NEO4J_USER: "neo4j",
        NEO4J_PASSWORD: "strong-password",
      }),
    ).toBe("graph_unavailable");
  });

  it("honours the explicit off switch even when Neo4j is configured", async () => {
    expect(await fallbackReason({ ...NEO4J_ENV, RETRIEVAL_GRAPH_ENABLED: "false" })).toBe(
      "graph_unavailable",
    );
  });
});
