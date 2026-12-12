import type {
  GraphRetrievalStatus,
  RankedCandidate,
  RetrievalArmTrace,
  RetrievalCandidate,
  RetrievalCandidateTrace,
  RetrievalPrincipal,
  RetrievalRequest,
  RetrievalResult,
  RetrievedChunk,
  RetrievalTimings,
} from "./contracts";
import { RetrievalError, isRetrievalError } from "./errors";
import { AUTHORITY_PRECEDENCE, authorityDescriptor, findAuthorityOverlapReport } from "./authority";
import { fuseWithPolicy, resolveFusionPolicy, type FusionPolicy } from "./fusion-policy";
import type { FusedCandidate } from "./fusion";
import { aliasCandidateKeys, expandQueryTerms, type QueryExpansion } from "./expand";
import { planQueryVariants, type QueryPlan, type QueryVariant } from "./multilingual";
import {
  estimateChunkTokens,
  normalizeRetrievalRequest,
  resolveContextTokenBudget,
  RETRIEVAL_LIMITS,
} from "./policy";
import { applySectionIntent, detectSectionIntent } from "./section-intent";
import type {
  AliasPort,
  EmbeddingPort,
  GraphRetrievalPort,
  RerankPort,
  RetrievalIndexPort,
} from "./ports";
import { queryTerms } from "./tokenize";

export interface RetrievalServiceDependencies {
  readonly index: RetrievalIndexPort;
  readonly embedding: EmbeddingPort;
  readonly reranker?: RerankPort | null;
  /**
   * Optional brand-to-substance lookup. When it is missing or fails, the
   * lexical arm searches the original query; expansion is a recall aid, not a
   * correctness requirement.
   */
  readonly aliases?: AliasPort | null;
  /**
   * Optional third arm over published graph evidence. Its outage degrades to
   * the hybrid result; it never fails retrieval.
   */
  readonly graph?: GraphRetrievalPort | null;
  /**
   * When true, a reranker outage fails the request instead of silently
   * returning fusion order. Set this in production deployments where ranking
   * quality is a stated guarantee.
   */
  readonly requireRerank?: boolean;
  /**
   * Token budget for the final composed context (see policy.ts). `undefined`
   * selects the default (4000), `null` disables the cap (e.g. an offline
   * benchmark that measures recall at a fixed chunk limit), a positive number
   * is the budget. A per-search `SearchOptions.contextTokenBudget` overrides.
   */
  readonly contextTokenBudget?: number | null;
  /** Collapse identical same-medicine passages before reranking. Default true. */
  readonly dedupe?: boolean;
  /** Run the deterministic Arabic query expansion. Default true. */
  readonly queryVariants?: boolean;
  /** Fusion policy. Defaults to the measured baseline (plain RRF, 50 slots). */
  readonly fusion?: FusionPolicy;
  readonly now?: () => number;
  readonly warn?: (message: string) => void;
}

export interface SearchOptions {
  readonly signal?: AbortSignal;
  /**
   * Explicit query variants for a translation layer or an offline experiment.
   * When present they replace the built-in Arabic glossary expansion. The
   * first variant is the primary query and keeps full fusion weight; later
   * variants are weighted by the fusion policy's `variantWeight`. The caller
   * is responsible for making every variant ask the same question.
   */
  readonly queryVariants?: readonly QueryVariant[];
  /**
   * Query used for the cross-encoder. Only takes effect with explicit
   * variants; without it the original query is used.
   */
  readonly rerankQuery?: string;
  /**
   * Per-search token-budget override. `null` disables the cap for this search;
   * `undefined` uses the service-level budget / default. Server-side callers
   * only (offline evaluation); never model- or request-controlled.
   */
  readonly contextTokenBudget?: number | null;
}

interface Timings {
  embeddingMs: number;
  denseMs: number;
  lexicalMs: number;
  graphMs: number;
  loadMs: number;
  fusionMs: number;
  rerankMs: number;
}

function roundedTimings(timings: Timings): RetrievalTimings {
  return {
    embeddingMs: Math.round(timings.embeddingMs),
    denseMs: Math.round(timings.denseMs),
    lexicalMs: Math.round(timings.lexicalMs),
    graphMs: Math.round(timings.graphMs),
    loadMs: Math.round(timings.loadMs),
    fusionMs: Math.round(timings.fusionMs),
    rerankMs: Math.round(timings.rerankMs),
  };
}

/**
 * The retrieval use case.
 *
 * One call executes the whole fixed pipeline: query embedding, dense and BM25
 * arms in parallel, fusion under a declared policy, and cross-encoder
 * reranking. The model never chooses an arm or sees an intermediate ranking.
 */
export function createRetrievalService(dependencies: RetrievalServiceDependencies) {
  const now = dependencies.now ?? (() => performance.now());
  const reranker = dependencies.reranker ?? null;
  // Fail closed when reranking is a stated guarantee: a deployment that sets
  // requireRerank without configuring a reranker must fail loudly at
  // construction, not silently return fusion order on every search. With
  // requireRerank=false (the default) a missing reranker stays the documented
  // degraded mode and diagnostics report rerank:"disabled".
  if (dependencies.requireRerank && !reranker) {
    throw new RetrievalError(
      "RETRIEVAL_NOT_CONFIGURED",
      "Reranking is required (requireRerank=true) but no reranker is configured",
    );
  }
  const serviceTokenBudget = resolveContextTokenBudget(dependencies.contextTokenBudget);
  const aliases = dependencies.aliases ?? null;
  const dedupeEnabled = dependencies.dedupe ?? true;
  const variantsEnabled = dependencies.queryVariants ?? true;
  const graph = dependencies.graph ?? null;
  const fusionPolicy = resolveFusionPolicy(dependencies.fusion ?? {});

  return {
    async search(
      principal: RetrievalPrincipal,
      request: RetrievalRequest,
      options: SearchOptions = {},
    ): Promise<RetrievalResult> {
      if (!principal || typeof principal.actorId !== "string" || !principal.actorId.trim()) {
        throw new RetrievalError("RETRIEVAL_UNAUTHENTICATED", "Authentication required");
      }
      const { query, limit, filter, includeCandidateIds } = normalizeRetrievalRequest(request);
      const tokenBudget =
        options.contextTokenBudget !== undefined
          ? resolveContextTokenBudget(options.contextTokenBudget)
          : serviceTokenBudget;
      const startedAt = now();
      const timings: Timings = {
        embeddingMs: 0,
        denseMs: 0,
        lexicalMs: 0,
        graphMs: 0,
        loadMs: 0,
        fusionMs: 0,
        rerankMs: 0,
      };
      const terms = queryTerms(query, RETRIEVAL_LIMITS.maxQueryTerms);

      // Brand aliases are resolved before the lexical arm so a brand the corpus
      // never spells out still reaches the substance its documents use. A
      // failed lookup degrades to the original query instead of failing search.
      let expansion: QueryExpansion = {
        terms,
        expandedTerms: [],
        ambiguousAliases: [],
      };
      if (aliases) {
        try {
          const keys = aliasCandidateKeys(terms);
          const matches = keys.length > 0 ? await aliases.resolveAliases(keys) : [];
          expansion = expandQueryTerms(terms, matches);
        } catch {
          dependencies.warn?.("Alias expansion failed; searching the original query");
        }
      }

      // The plan is pure and cheap for a non-Arabic query, and the graph arm
      // needs its Latin terms, so it is computed before the arm starts.
      const queryPlan: QueryPlan =
        options.queryVariants && options.queryVariants.length > 0
          ? {
              variants: options.queryVariants,
              applied: false,
              terms: [],
              rerankQuery: options.rerankQuery ?? query,
            }
          : variantsEnabled
            ? planQueryVariants(query)
            : {
                variants: [{ id: "original", query }],
                applied: false,
                terms: [],
                rerankQuery: query,
              };

      // The graph arm does not need the query embedding, so it starts before
      // the embedding call and overlaps both hybrid arms. A graph outage is
      // contained here: retrieval continues with dense + lexical + rerank.
      let graphStatus: GraphRetrievalStatus = graph ? "applied" : "disabled";
      // The build id the graph arm served, read from the same published
      // entities as the candidates. It stays null when the arm is disabled,
      // fails, or matches no published entity.
      let graphBuildId: string | null = null;
      // The graph arm gets the same Latin vocabulary as the lexical arm: brand
      // aliases plus the Arabic glossary expansion. For a non-Arabic query the
      // plan adds no terms, so the graph input is unchanged.
      const graphTerms = [...new Set([...expansion.terms, ...queryPlan.terms])];
      const graphCandidatesPromise: Promise<RankedCandidate[]> = graph
        ? (async () => {
            const startedAt = now();
            try {
              const outcome = await graph.search({
                query,
                terms: graphTerms,
                limit: RETRIEVAL_LIMITS.graphCandidates,
                filter,
              });
              graphBuildId = outcome.buildId;
              return normalizeGraphCandidates(outcome.candidates, RETRIEVAL_LIMITS.graphCandidates);
            } catch (cause) {
              graphStatus = "failed";
              graphBuildId = null;
              dependencies.warn?.(
                `Graph retrieval failed; returning hybrid results: ${
                  cause instanceof Error ? cause.message : "unknown error"
                }`,
              );
              return [];
            } finally {
              timings.graphMs = now() - startedAt;
            }
          })()
        : Promise.resolve([]);

      let queryEmbedding: number[];
      const embeddingStartedAt = now();
      try {
        // The first variant is the primary query. With built-in variants it is
        // always the request query; an explicit translation list may supply a
        // different first string, and embedding the request text instead would
        // silently search a vector the caller never asked for.
        queryEmbedding = await dependencies.embedding.embedQuery(
          queryPlan.variants[0]!.query,
          options.signal,
        );
      } catch (cause) {
        if (isRetrievalError(cause)) throw cause;
        throw new RetrievalError("RETRIEVAL_EMBEDDING_FAILED", "Query embedding failed", { cause });
      } finally {
        timings.embeddingMs += now() - embeddingStartedAt;
      }

      let armResults: Array<{
        dense: Awaited<ReturnType<RetrievalIndexPort["denseSearch"]>>;
        lexical: Awaited<ReturnType<RetrievalIndexPort["lexicalSearch"]>>;
      }>;
      let graphCandidates: RankedCandidate[];
      try {
        const [variantResults, graph] = await Promise.all([
          Promise.all(
            queryPlan.variants.map(async (variant, index) => {
              // The first variant reuses the query embedding computed above;
              // an Arabic expansion needs its own cross-lingual vector.
              const vector =
                index === 0
                  ? queryEmbedding
                  : await (async () => {
                      const variantStartedAt = now();
                      try {
                        return await dependencies.embedding.embedQuery(
                          variant.query,
                          options.signal,
                        );
                      } finally {
                        timings.embeddingMs += now() - variantStartedAt;
                      }
                    })();
              const variantTerms = [
                ...new Set([
                  ...queryTerms(variant.query, RETRIEVAL_LIMITS.maxQueryTerms),
                  ...expansion.expandedTerms,
                ]),
              ];
              const [dense, lexical] = await Promise.all([
                (async () => {
                  const startedAt = now();
                  try {
                    return await dependencies.index.denseSearch({
                      embedding: vector,
                      model: dependencies.embedding.model,
                      limit: RETRIEVAL_LIMITS.denseCandidates,
                      filter,
                    });
                  } finally {
                    timings.denseMs += now() - startedAt;
                  }
                })(),
                (async () => {
                  const startedAt = now();
                  try {
                    return await dependencies.index.lexicalSearch({
                      terms: variantTerms,
                      model: dependencies.embedding.model,
                      limit: RETRIEVAL_LIMITS.lexicalCandidates,
                      filter,
                    });
                  } finally {
                    timings.lexicalMs += now() - startedAt;
                  }
                })(),
              ]);
              return { dense, lexical };
            }),
          ),
          graphCandidatesPromise,
        ]);
        armResults = variantResults;
        graphCandidates = graph;
      } catch (cause) {
        if (isRetrievalError(cause)) throw cause;
        throw new RetrievalError("RETRIEVAL_INDEX_FAILED", "Retrieval index query failed", {
          cause,
        });
      }

      const candidateArms: RetrievalArmTrace[] = armResults.flatMap((result, index) => {
        const variant = queryPlan.variants[index]?.id ?? "original";
        return [
          { arm: "dense" as const, variant, candidates: result.dense },
          { arm: "lexical" as const, variant, candidates: result.lexical },
        ];
      });
      if (graphCandidates.length > 0) {
        candidateArms.push({ arm: "graph", variant: "original", candidates: graphCandidates });
      }

      // The variant index is what gives a translated query list its own fusion
      // weight. Arm lists are produced in variant order, so the index of the
      // variant that produced a list is the list's position divided by two;
      // the graph list belongs to the original query.
      const policyInputs = candidateArms.map((list, index) => ({
        ...list,
        variantIndex: list.arm === "graph" ? 0 : Math.floor(index / 2),
      }));

      const fusionStartedAt = now();
      const fused = fuseWithPolicy(policyInputs, fusionPolicy);
      timings.fusionMs = now() - fusionStartedAt;

      if (fused.length === 0) {
        return {
          chunks: [],
          authorityOverlaps: [],
          authorityPolicy: AUTHORITY_PRECEDENCE,
          diagnostics: {
            embeddingModel: dependencies.embedding.model,
            rerankerModel: reranker?.model ?? null,
            denseCandidates: uniqueCandidateCount(armResults.map((result) => result.dense)),
            lexicalCandidates: uniqueCandidateCount(armResults.map((result) => result.lexical)),
            graphCandidates: graphCandidates.length,
            fusedCandidates: 0,
            rerankedCandidates: 0,
            returnedChunks: 0,
            droppedForInjection: 0,
            deduplicatedCandidates: 0,
            diversityDropped: 0,
            rerank: reranker ? "applied" : "disabled",
            graph: graphStatus,
            graphBuildId: graphStatus === "applied" ? graphBuildId : null,
            elapsedMs: Math.round(now() - startedAt),
            queryVariants: queryPlan.variants.length,
            expandedTerms: expansion.expandedTerms,
            ambiguousAliases: expansion.ambiguousAliases,
            sectionIntent: null,
            sectionIntentDemoted: 0,
            fusionStrategy: fusionPolicy.strategy,
            rerankPool: 0,
            timings: roundedTimings(timings),
            estimatedContextTokens: 0,
            contextTokenBudget: tokenBudget,
            droppedForTokenBudget: 0,
            authorityOverlapTotal: 0,
            authorityOverlapTruncated: false,
            authorityOverlapLimit: findAuthorityOverlapReport([]).limit,
            authorityOverlapPoolSize: 0,
          },
          ...(includeCandidateIds
            ? {
                candidateChunkIds: [] as string[],
                candidateArms: [],
                candidateOrder: [] as RetrievalCandidateTrace[],
              }
            : {}),
        };
      }

      const candidateIds = fused.slice(0, fusionPolicy.rerankCandidates).map((c) => c.chunkId);
      const loadStartedAt = now();
      const loaded = await dependencies.index.loadCandidates(candidateIds);
      timings.loadMs = now() - loadStartedAt;
      const byId = new Map(loaded.map((candidate) => [candidate.chunkId, candidate]));
      const loadedOrdered = fused
        .map((candidate) => byId.get(candidate.chunkId))
        .filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate));
      // Near-duplicate sources are common (the same SmPC mirrored under several
      // document parts). Collapsing them before the cross-encoder spends its
      // window on distinct evidence instead of siblings.
      const deduped = dedupeEnabled
        ? dedupeCandidates(loadedOrdered)
        : { kept: loadedOrdered, dropped: 0 };
      const ordered = deduped.kept;

      // Reranking only runs on a pool with something to order; with a single
      // candidate (or none) the reranker is never applied, so it is not
      // reported as applied.
      let rerankStatus: RetrievalResult["diagnostics"]["rerank"] =
        reranker && ordered.length > 1 ? "applied" : "disabled";
      let reranked: Array<{ candidate: (typeof ordered)[number]; score?: number }> = ordered.map(
        (candidate) => ({ candidate }),
      );

      if (reranker && ordered.length > 1) {
        const rerankStartedAt = now();
        try {
          // A cross-encoder has never seen the Algerian brand either, so an
          // expanded query is reranked with the substance terms included. The
          // brand stays in the string; the substance is what anchors the score.
          const rerankQuery =
            options.queryVariants && options.queryVariants.length > 0
              ? queryPlan.rerankQuery
              : queryPlan.applied
                ? queryPlan.rerankQuery
                : expansion.expandedTerms.length > 0
                  ? expansion.terms.join(" ")
                  : query;
          const ranked = await reranker.rerank({
            query: rerankQuery,
            documents: ordered.map((candidate) => candidate.contextualizedContent),
            topN: Math.min(ordered.length, fusionPolicy.rerankCandidates),
            ...(options.signal ? { signal: options.signal } : {}),
          });
          const seen = new Set<number>();
          const reordered: typeof reranked = [];
          for (const item of ranked) {
            if (!Number.isInteger(item.index) || item.index < 0 || item.index >= ordered.length) {
              continue;
            }
            if (seen.has(item.index)) continue;
            seen.add(item.index);
            reordered.push({
              candidate: ordered[item.index]!,
              ...(Number.isFinite(item.score) ? { score: item.score } : {}),
            });
          }
          // A reranker may return fewer rows than it was given; keep the rest
          // in fusion order rather than losing candidates.
          for (let index = 0; index < ordered.length; index += 1) {
            if (seen.has(index)) continue;
            reordered.push({ candidate: ordered[index]! });
          }
          reranked = reordered;
        } catch (cause) {
          if (dependencies.requireRerank) {
            throw new RetrievalError("RETRIEVAL_RERANK_FAILED", "Reranking failed", { cause });
          }
          rerankStatus = "failed";
          dependencies.warn?.("Retrieval reranker failed; returning fusion order");
        } finally {
          timings.rerankMs = now() - rerankStartedAt;
        }
      }

      // A query that names a clinical section is asking for clinical prose.
      // Register rows keep their evidence but move behind the passages that
      // can actually answer the question; nothing is dropped.
      const sectionIntent = detectSectionIntent(query);
      const intentOrdering = applySectionIntent(reranked, sectionIntent, (item) => ({
        sectionCodes: item.candidate.sectionCodes,
        documentType: item.candidate.documentType,
      }));

      // Authority overlaps are computed over the whole eligible reranked pool
      // (after dedupe + rerank + section-intent ordering, before limit /
      // diversity / token-budget truncation), not only over the chunks that
      // survive final selection. Pool candidates carry every field the pure
      // authority report needs (medicineIds, sectionCodes, sourceId,
      // authorityLevel, content, publicationDate), so no metadata is missing.
      // Injection-risk candidates are excluded: they are never passages.
      // Note: a reported group may therefore reference a pool chunk that final
      // selection truncated; diagnostics carry the pool total/truncation so
      // callers can distinguish "no conflicts" from "conflicts cut by a limit".
      const overlapPool = intentOrdering.ordered
        .map((item) => item.candidate)
        .filter((candidate) => !candidate.injectionRisk);
      const overlapReport = findAuthorityOverlapReport(overlapPool);

      const perArtifact = new Map<string, number>();
      const selected: RetrievedChunk[] = [];
      let droppedForInjection = 0;
      let diversityDropped = 0;
      let droppedForTokenBudget = 0;
      let estimatedContextTokens = 0;
      for (const { candidate, score } of intentOrdering.ordered) {
        if (candidate.injectionRisk) {
          droppedForInjection += 1;
          continue;
        }
        const count = perArtifact.get(candidate.artifactId) ?? 0;
        if (count >= RETRIEVAL_LIMITS.maxChunksPerArtifact) {
          diversityDropped += 1;
          continue;
        }
        // Token-budgeted final selection, after rerank + intent ordering.
        // Estimate on the longer of content / contextualizedContent so the
        // bound holds for whichever surface a consumer renders. The first
        // eligible chunk is always kept, even if it alone exceeds the budget.
        // Later chunks that would exceed the budget are passed over (counted
        // in droppedForTokenBudget); a smaller later chunk may still fit.
        const estimatedTokens = estimateChunkTokens(
          candidate.content.length >= (candidate.contextualizedContent?.length ?? 0)
            ? candidate.content
            : candidate.contextualizedContent,
        );
        if (
          tokenBudget !== null &&
          selected.length > 0 &&
          estimatedContextTokens + estimatedTokens > tokenBudget
        ) {
          droppedForTokenBudget += 1;
          continue;
        }
        perArtifact.set(candidate.artifactId, count + 1);
        estimatedContextTokens += estimatedTokens;
        const descriptor = authorityDescriptor(candidate.authorityLevel);
        selected.push({
          ...candidate,
          authority: {
            level: descriptor.level,
            tier: candidate.authorityTier,
            label: descriptor.label,
            official: descriptor.official,
            description: descriptor.description,
          },
          scores: scoresFor(candidate.chunkId, fused, score, estimatedTokens),
          citation: {
            chunkId: candidate.chunkId,
            label: citationLabel(candidate),
          },
        });
        if (selected.length >= limit) break;
      }

      return {
        chunks: selected,
        authorityOverlaps: [...overlapReport.overlaps],
        authorityPolicy: AUTHORITY_PRECEDENCE,
        diagnostics: {
          embeddingModel: dependencies.embedding.model,
          rerankerModel: reranker?.model ?? null,
          denseCandidates: uniqueCandidateCount(armResults.map((result) => result.dense)),
          lexicalCandidates: uniqueCandidateCount(armResults.map((result) => result.lexical)),
          graphCandidates: graphCandidates.length,
          fusedCandidates: fused.length,
          rerankedCandidates: reranked.length,
          returnedChunks: selected.length,
          droppedForInjection,
          deduplicatedCandidates: deduped.dropped,
          diversityDropped,
          rerank: rerankStatus,
          graph: graphStatus,
          graphBuildId: graphStatus === "applied" ? graphBuildId : null,
          elapsedMs: Math.round(now() - startedAt),
          queryVariants: queryPlan.variants.length,
          expandedTerms: expansion.expandedTerms,
          ambiguousAliases: expansion.ambiguousAliases,
          sectionIntent: sectionIntent?.code ?? null,
          sectionIntentDemoted: intentOrdering.demoted,
          fusionStrategy: fusionPolicy.strategy,
          rerankPool: ordered.length,
          timings: roundedTimings(timings),
          estimatedContextTokens,
          contextTokenBudget: tokenBudget,
          droppedForTokenBudget,
          authorityOverlapTotal: overlapReport.total,
          authorityOverlapTruncated: overlapReport.truncated,
          authorityOverlapLimit: overlapReport.limit,
          authorityOverlapPoolSize: overlapPool.length,
        },
        ...(includeCandidateIds
          ? {
              candidateChunkIds: fused.map((candidate) => candidate.chunkId),
              candidateArms,
              candidateOrder: reranked.map(({ candidate, score }) => ({
                chunkId: candidate.chunkId,
                ...(score !== undefined ? { rerank: score } : {}),
              })),
            }
          : {}),
      };
    },
  };
}

export type RetrievalService = ReturnType<typeof createRetrievalService>;

function scoresFor(
  chunkId: string,
  fused: readonly FusedCandidate[],
  rerankScore: number | undefined,
  estimatedTokens?: number,
): RetrievedChunk["scores"] {
  const match = fused.find((candidate) => candidate.chunkId === chunkId);
  return {
    ...(match?.denseScore !== undefined ? { dense: match.denseScore } : {}),
    ...(match?.denseRank !== undefined ? { denseRank: match.denseRank } : {}),
    ...(match?.lexicalScore !== undefined ? { lexical: match.lexicalScore } : {}),
    ...(match?.lexicalRank !== undefined ? { lexicalRank: match.lexicalRank } : {}),
    ...(match?.graphScore !== undefined ? { graph: match.graphScore } : {}),
    ...(match?.graphRank !== undefined ? { graphRank: match.graphRank } : {}),
    rrf: match?.rrfScore ?? 0,
    ...(rerankScore !== undefined ? { rerank: rerankScore } : {}),
    ...(estimatedTokens !== undefined ? { estimatedTokens } : {}),
  };
}

/**
 * The graph adapter already ranks its candidates, but the service re-ranks
 * them so a future adapter cannot inject an out-of-order or duplicate list
 * into fusion. RRF consumes the rank, so this is a correctness boundary, not
 * a cosmetic sort.
 */
function uniqueCandidateCount(lists: readonly (readonly RankedCandidate[])[]): number {
  const seen = new Set<string>();
  for (const list of lists) {
    for (const candidate of list) seen.add(candidate.chunkId);
  }
  return seen.size;
}

function normalizeGraphCandidates(
  candidates: readonly RankedCandidate[],
  limit: number,
): RankedCandidate[] {
  const seen = new Set<string>();
  const normalized: Array<{ chunkId: string; score: number }> = [];
  for (const candidate of candidates) {
    if (!candidate || typeof candidate.chunkId !== "string" || candidate.chunkId.length === 0) {
      continue;
    }
    if (!Number.isFinite(candidate.score)) continue;
    if (seen.has(candidate.chunkId)) continue;
    seen.add(candidate.chunkId);
    normalized.push({ chunkId: candidate.chunkId, score: candidate.score });
  }
  return normalized
    .sort((left, right) => right.score - left.score || left.chunkId.localeCompare(right.chunkId))
    .slice(0, limit)
    .map((candidate, index) => ({ ...candidate, rank: index + 1 }));
}

/**
 * Collapse identical passages before the reranker.
 *
 * Only exact normalized text is collapsed, and only when the two chunks belong
 * to the same artifact or share a medicine id. Two products can carry the same
 * sentence and still answer different questions, and a passage that differs by
 * one dose or one negation is different evidence. Near-duplicate merging is
 * therefore not done here: it would trade a measured recall loss for an
 * unmeasured clinical risk.
 */
function dedupeCandidates(candidates: readonly RetrievalCandidate[]): {
  readonly kept: RetrievalCandidate[];
  readonly dropped: number;
} {
  const kept: RetrievalCandidate[] = [];
  const byText = new Map<string, RetrievalCandidate[]>();
  let dropped = 0;

  for (const candidate of candidates) {
    const normalized = normalizeContent(candidate.content);
    if (!normalized) {
      kept.push(candidate);
      continue;
    }
    const sameText = byText.get(normalized) ?? [];
    const duplicate = sameText.some(
      (existing) =>
        existing.artifactId === candidate.artifactId ||
        existing.medicineIds.some((medicine) => candidate.medicineIds.includes(medicine)),
    );
    if (duplicate) {
      dropped += 1;
      continue;
    }
    sameText.push(candidate);
    byText.set(normalized, sameText);
    kept.push(candidate);
  }

  return { kept, dropped };
}

/**
 * The dedupe key is deliberately the same normalization the V2 evidence gold
 * uses: Unicode composition and whitespace runs only. Accents, digits, and
 * punctuation survive, so `3,5 g` and `35 g` are never the same passage and a
 * negation is never normalized away.
 */
function normalizeContent(content: string): string {
  return content.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

function citationLabel(candidate: {
  readonly sourceName: string;
  readonly documentType: string;
  readonly sectionHeading: string;
  readonly authorityLevel: number;
}): string {
  // The rank is part of the citation, so it must survive truncation: a long
  // source name or section heading may be cut, the authority marker may not.
  const rank = `autorité ${candidate.authorityLevel}/4`;
  const prefix = `${candidate.sourceName} · ${candidate.documentType} · `;
  const suffix = ` (${rank})`;
  const budget = Math.max(0, 180 - suffix.length);
  const room = budget - prefix.length;
  if (room <= 0) {
    // No room for the heading. Shorten the prefix instead, so the authority
    // suffix is always kept.
    const ellipsis = budget > 3 ? "..." : "";
    const shortened =
      prefix.length > budget
        ? `${prefix.slice(0, Math.max(0, budget - ellipsis.length))}${ellipsis}`
        : prefix;
    return `${shortened}${suffix}`;
  }
  const heading =
    candidate.sectionHeading.length > room
      ? `${candidate.sectionHeading.slice(0, Math.max(0, room - 3))}...`
      : candidate.sectionHeading;
  return `${prefix}${heading}${suffix}`;
}
