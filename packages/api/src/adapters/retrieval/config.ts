import { RetrievalError, resolveFusionPolicy, type FusionPolicy } from "@repo/services/retrieval";

/**
 * Retrieval runtime configuration.
 *
 * These keys are owner-approved extension settings, so they are read directly
 * instead of being added to the generator-owned server schema. They are
 * server-only: never prefix them with NEXT_PUBLIC_ or EXPO_PUBLIC_.
 */

export interface EmbeddingRuntimeConfig {
  readonly url: string;
  readonly model: string;
  /**
   * The revision of the served model snapshot, asserted by the operator via
   * `RETRIEVAL_EMBEDDING_REVISION`. The TEI/OpenAI response carries no
   * revision, so this is the only way the HTTP path can name one. Null means
   * unasserted, which the embedding-space guard treats as "(no revision)".
   */
  readonly revision: string | null;
  readonly dimensions: number;
  readonly mode: "tei" | "openai";
  readonly apiKey?: string;
  readonly timeoutMs: number;
  readonly batchSize: number;
}

export interface RerankerRuntimeConfig {
  readonly url: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly timeoutMs: number;
  /**
   * Documents per HTTP request. TEI rejects a request whose `texts` array
   * exceeds its `max_client_batch_size` (32 by default), so a wider rerank
   * window must be split rather than sent whole.
   */
  readonly batchSize: number;
}

export interface GraphRuntimeConfig {
  readonly url: string;
  readonly user: string;
  readonly password: string;
  readonly database: string;
  readonly timeoutMs: number;
  readonly entityLimit: number;
  readonly neighborLimit: number;
  readonly evidenceLimit: number;
  readonly chunkLimit: number;
  readonly candidateLimit: number;
}

export interface RetrievalRuntimeConfig {
  readonly embedding: EmbeddingRuntimeConfig;
  readonly reranker: RerankerRuntimeConfig | null;
  /**
   * Null when the graph arm is disabled. The arm is on by default when a real
   * `NEO4J_HTTP_URL` is configured; `RETRIEVAL_GRAPH_ENABLED=false` turns it
   * off, and an explicit `true` without a Neo4j target is a configuration
   * error, not a silent no-op.
   */
  readonly graph: GraphRuntimeConfig | null;
  readonly requireRerank: boolean;
  /** Collapse identical same-medicine passages before reranking. Default true. */
  readonly dedupe: boolean;
  /**
   * Run the deterministic Arabic query expansion. Default false: the 2x2
   * experiment showed +2 pp candidate recall but -2 pp evidence R@1/R@5 and a
   * halved Arabic MRR, because the Latin expansion pulls French chunks over
   * the Arabic result. Enable only to reproduce that experiment.
   */
  readonly queryVariants: boolean;
  /**
   * Fusion and rerank-pool policy. Defaults to the measured baseline: plain
   * RRF over dense, lexical and graph, truncated to 50 candidates. The knobs
   * exist so a policy can be measured as a cell of an experiment matrix; they
   * are not per-request options.
   */
  readonly fusion: FusionPolicy;
}

const BGE_M3_DIMENSIONS = 1024;

function trimmed(value: string | undefined): string | undefined {
  const result = value?.trim();
  return result ? result : undefined;
}

function positiveInteger(value: string | undefined, fallback: number, name: string): number {
  if (!value) return fallback;
  // Number() rather than parseInt(): parseInt("1.5") is 1, so a typo would
  // silently change a limit instead of failing the configuration.
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new RetrievalError("RETRIEVAL_NOT_CONFIGURED", `${name} must be a positive integer`);
  }
  return parsed;
}

function nonNegativeInteger(value: string | undefined, fallback: number, name: string): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new RetrievalError("RETRIEVAL_NOT_CONFIGURED", `${name} must be a non-negative integer`);
  }
  return parsed;
}

function nonNegativeNumber(value: string | undefined, fallback: number, name: string): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new RetrievalError("RETRIEVAL_NOT_CONFIGURED", `${name} must be a non-negative number`);
  }
  return parsed;
}

/**
 * Fusion policy from the environment.
 *
 * The defaults reproduce the measured baseline exactly, so an environment that
 * sets none of these keys keeps the published behaviour. A policy is resolved
 * once per service construction; a request can never change it.
 */
function readFusionRuntimeConfig(env: NodeJS.ProcessEnv): FusionPolicy {
  const strategy = (trimmed(env.RETRIEVAL_FUSION_STRATEGY) ?? "rrf").toLowerCase();
  try {
    return resolveFusionPolicy({
      strategy: strategy as FusionPolicy["strategy"],
      rrfK: nonNegativeInteger(env.RETRIEVAL_FUSION_RRF_K, 60, "RETRIEVAL_FUSION_RRF_K"),
      weights: {
        dense: nonNegativeNumber(
          env.RETRIEVAL_FUSION_WEIGHT_DENSE,
          1,
          "RETRIEVAL_FUSION_WEIGHT_DENSE",
        ),
        lexical: nonNegativeNumber(
          env.RETRIEVAL_FUSION_WEIGHT_LEXICAL,
          1,
          "RETRIEVAL_FUSION_WEIGHT_LEXICAL",
        ),
        graph: nonNegativeNumber(
          env.RETRIEVAL_FUSION_WEIGHT_GRAPH,
          1,
          "RETRIEVAL_FUSION_WEIGHT_GRAPH",
        ),
      },
      fusionCandidates: positiveInteger(
        env.RETRIEVAL_FUSION_CANDIDATES,
        50,
        "RETRIEVAL_FUSION_CANDIDATES",
      ),
      graphReserved: nonNegativeInteger(
        env.RETRIEVAL_GRAPH_RESERVED,
        0,
        "RETRIEVAL_GRAPH_RESERVED",
      ),
      rerankCandidates: positiveInteger(
        env.RETRIEVAL_RERANK_CANDIDATES,
        50,
        "RETRIEVAL_RERANK_CANDIDATES",
      ),
      variantWeight: nonNegativeNumber(
        env.RETRIEVAL_FUSION_VARIANT_WEIGHT,
        1,
        "RETRIEVAL_FUSION_VARIANT_WEIGHT",
      ),
    });
  } catch (cause) {
    throw new RetrievalError(
      "RETRIEVAL_NOT_CONFIGURED",
      cause instanceof Error ? cause.message : "Invalid retrieval fusion policy",
      { cause },
    );
  }
}

function readGraphRuntimeConfig(env: NodeJS.ProcessEnv): GraphRuntimeConfig {
  const url = trimmed(env.NEO4J_HTTP_URL);
  const user = trimmed(env.NEO4J_USER);
  const password = env.NEO4J_PASSWORD;
  if (!url || !user || !password) {
    throw new RetrievalError(
      "RETRIEVAL_NOT_CONFIGURED",
      "Graph retrieval is enabled but NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD are not all set; set RETRIEVAL_GRAPH_ENABLED=false to disable the arm",
    );
  }
  if (!/^https?:\/\//i.test(url)) {
    throw new RetrievalError("RETRIEVAL_NOT_CONFIGURED", "NEO4J_HTTP_URL must be an http(s) URL");
  }
  if (
    /REPLACE_WITH|CHANGE_ME/iu.test(url) ||
    /REPLACE_WITH|CHANGE_ME/iu.test(user) ||
    /REPLACE_WITH|CHANGE_ME/iu.test(password)
  ) {
    throw new RetrievalError(
      "RETRIEVAL_NOT_CONFIGURED",
      "NEO4J_HTTP_URL, NEO4J_USER, and NEO4J_PASSWORD still contain placeholder values",
    );
  }
  const database = trimmed(env.NEO4J_DATABASE) ?? "neo4j";
  if (!/^[A-Za-z0-9_.-]+$/u.test(database)) {
    throw new RetrievalError(
      "RETRIEVAL_NOT_CONFIGURED",
      "NEO4J_DATABASE contains unsupported characters",
    );
  }
  return {
    url: url.replace(/\/+$/, ""),
    user,
    password,
    database,
    timeoutMs: positiveInteger(env.RETRIEVAL_GRAPH_TIMEOUT_MS, 3_000, "RETRIEVAL_GRAPH_TIMEOUT_MS"),
    entityLimit: positiveInteger(
      env.RETRIEVAL_GRAPH_ENTITY_LIMIT,
      24,
      "RETRIEVAL_GRAPH_ENTITY_LIMIT",
    ),
    neighborLimit: positiveInteger(
      env.RETRIEVAL_GRAPH_NEIGHBOR_LIMIT,
      48,
      "RETRIEVAL_GRAPH_NEIGHBOR_LIMIT",
    ),
    evidenceLimit: positiveInteger(
      env.RETRIEVAL_GRAPH_EVIDENCE_LIMIT,
      160,
      "RETRIEVAL_GRAPH_EVIDENCE_LIMIT",
    ),
    chunkLimit: positiveInteger(
      env.RETRIEVAL_GRAPH_CHUNK_LIMIT,
      200,
      "RETRIEVAL_GRAPH_CHUNK_LIMIT",
    ),
    candidateLimit: positiveInteger(
      env.RETRIEVAL_GRAPH_CANDIDATE_LIMIT,
      30,
      "RETRIEVAL_GRAPH_CANDIDATE_LIMIT",
    ),
  };
}

export function readRetrievalRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
): RetrievalRuntimeConfig {
  const url = trimmed(env.RETRIEVAL_EMBEDDING_URL);
  if (!url) {
    throw new RetrievalError(
      "RETRIEVAL_NOT_CONFIGURED",
      "Retrieval is not configured: set RETRIEVAL_EMBEDDING_URL to a BGE-M3 HTTP endpoint and run bun run retrieval:ingest",
    );
  }
  if (!/^https?:\/\//i.test(url)) {
    throw new RetrievalError(
      "RETRIEVAL_NOT_CONFIGURED",
      "RETRIEVAL_EMBEDDING_URL must be an http(s) URL",
    );
  }

  const mode = (trimmed(env.RETRIEVAL_EMBEDDING_MODE) ?? "tei").toLowerCase();
  if (mode !== "tei" && mode !== "openai") {
    throw new RetrievalError(
      "RETRIEVAL_NOT_CONFIGURED",
      "RETRIEVAL_EMBEDDING_MODE must be tei or openai",
    );
  }

  const dimensions = positiveInteger(
    env.RETRIEVAL_EMBEDDING_DIMENSIONS,
    BGE_M3_DIMENSIONS,
    "RETRIEVAL_EMBEDDING_DIMENSIONS",
  );
  if (dimensions !== BGE_M3_DIMENSIONS) {
    throw new RetrievalError(
      "RETRIEVAL_NOT_CONFIGURED",
      `The retrieval schema stores ${BGE_M3_DIMENSIONS}-dimensional BGE-M3 vectors; RETRIEVAL_EMBEDDING_DIMENSIONS must be ${BGE_M3_DIMENSIONS}`,
    );
  }

  const rerankerUrl = trimmed(env.RETRIEVAL_RERANKER_URL);
  const reranker = rerankerUrl
    ? {
        url: rerankerUrl,
        model: trimmed(env.RETRIEVAL_RERANKER_MODEL) ?? "BAAI/bge-reranker-v2-m3",
        ...(trimmed(env.RETRIEVAL_RERANKER_API_KEY)
          ? { apiKey: trimmed(env.RETRIEVAL_RERANKER_API_KEY)! }
          : {}),
        timeoutMs: positiveInteger(
          env.RETRIEVAL_RERANKER_TIMEOUT_MS,
          10_000,
          "RETRIEVAL_RERANKER_TIMEOUT_MS",
        ),
        batchSize: Math.min(
          64,
          positiveInteger(env.RETRIEVAL_RERANKER_BATCH_SIZE, 32, "RETRIEVAL_RERANKER_BATCH_SIZE"),
        ),
      }
    : null;

  return {
    embedding: {
      url: url.replace(/\/+$/, ""),
      model: trimmed(env.RETRIEVAL_EMBEDDING_MODEL) ?? "BAAI/bge-m3",
      // The operator asserts the served snapshot's revision; an empty value
      // means unasserted, exactly like a variable that is not set at all.
      revision: trimmed(env.RETRIEVAL_EMBEDDING_REVISION) ?? null,
      dimensions,
      mode,
      ...(trimmed(env.RETRIEVAL_EMBEDDING_API_KEY)
        ? { apiKey: trimmed(env.RETRIEVAL_EMBEDDING_API_KEY)! }
        : {}),
      timeoutMs: positiveInteger(
        env.RETRIEVAL_EMBEDDING_TIMEOUT_MS,
        20_000,
        "RETRIEVAL_EMBEDDING_TIMEOUT_MS",
      ),
      batchSize: Math.min(
        64,
        positiveInteger(env.RETRIEVAL_EMBEDDING_BATCH_SIZE, 16, "RETRIEVAL_EMBEDDING_BATCH_SIZE"),
      ),
    },
    reranker,
    graph: graphEnabled(env) ? readGraphRuntimeConfig(env) : null,
    requireRerank: (trimmed(env.RETRIEVAL_REQUIRE_RERANK) ?? "false").toLowerCase() === "true",
    dedupe: (trimmed(env.RETRIEVAL_DEDUPE) ?? "true").toLowerCase() !== "false",
    queryVariants: (trimmed(env.RETRIEVAL_QUERY_VARIANTS) ?? "false").toLowerCase() === "true",
    fusion: readFusionRuntimeConfig(env),
  };
}

/**
 * Graph retrieval is on by default only when Neo4j is fully configured.
 *
 * `RETRIEVAL_GRAPH_ENABLED=false` is the explicit off switch. An explicit
 * `true` still validates every Neo4j variable and fails loudly. When the
 * flag is unset the arm turns on only when URL, user and password are all
 * present, real (non-placeholder) and the URL is http(s); any missing or
 * placeholder piece means "not configured" and disables the arm without
 * throwing, so a partial or placeholder `.env.local` cannot take retrieval
 * down. Explicit `true` is the operator saying the arm must be there.
 */
export function graphEnabled(env: NodeJS.ProcessEnv): boolean {
  const flag = (trimmed(env.RETRIEVAL_GRAPH_ENABLED) ?? "").toLowerCase();
  if (flag === "false") return false;
  if (flag === "true") return true;
  const url = trimmed(env.NEO4J_HTTP_URL);
  const user = trimmed(env.NEO4J_USER);
  const password = env.NEO4J_PASSWORD;
  if (!url || !user || !password?.trim()) return false;
  if (!/^https?:\/\//i.test(url)) return false;
  return !(
    /REPLACE_WITH|CHANGE_ME/iu.test(url) ||
    /REPLACE_WITH|CHANGE_ME/iu.test(user) ||
    /REPLACE_WITH|CHANGE_ME/iu.test(password)
  );
}
