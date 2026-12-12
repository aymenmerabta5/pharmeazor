import {
  RETRIEVAL_WIRE_VERSION,
  buildCitationStamp,
  type RetrievalWireInteractionResponse,
  type RetrievalWireRegistryResponse,
  type RetrievalWireResponse,
} from "@repo/contracts";
import type {
  InteractionLookupResult,
  RegistryLookupResult,
  RetrievalResult,
} from "@repo/services/retrieval";

/**
 * Map the service result onto the wire contract.
 *
 * The mapping is explicit rather than a spread so that adding a field to the
 * domain type cannot leak it onto the wire by accident, and so the citation
 * stamp is computed once, server-side, from the same dates the model is told
 * to quote.
 */
export function toRetrievalWireResponse(
  result: RetrievalResult,
  extra: {
    readonly expandedTerms?: readonly string[];
    readonly ambiguousAliases?: readonly string[];
  } = {},
): RetrievalWireResponse {
  return {
    ok: true,
    wireVersion: RETRIEVAL_WIRE_VERSION,
    chunks: result.chunks.map((chunk) => ({
      chunkId: chunk.chunkId,
      citation: chunk.citation.label,
      title: chunk.title,
      sectionHeading: chunk.sectionHeading,
      sectionPath: chunk.sectionPath,
      sectionCodes: chunk.sectionCodes,
      sourceId: chunk.sourceId,
      sourceName: chunk.sourceName,
      documentType: chunk.documentType,
      language: chunk.language,
      authorityLevel: chunk.authorityLevel,
      authorityTier: chunk.authorityTier,
      authority: chunk.authority,
      medicineNames: chunk.medicineNames,
      sourceUrls: chunk.sourceUrls,
      publicationDate: chunk.publicationDate,
      collectedAt: chunk.collectedAt,
      extractedAt: chunk.extractedAt,
      indexedAt: chunk.indexedAt,
      extractionStatus: chunk.extractionStatus,
      reviewRequired: chunk.reviewRequired,
      citationStamp: buildCitationStamp({
        sourceName: chunk.sourceName,
        publicationDate: chunk.publicationDate,
        extractedAt: chunk.extractedAt,
        extractionStatus: chunk.extractionStatus,
        reviewRequired: chunk.reviewRequired,
      }),
      content: chunk.content,
      contentTruncated: false,
    })),
    authorityPolicy: result.authorityPolicy,
    authorityOverlaps: result.authorityOverlaps.map((overlap) => ({
      medicineIds: overlap.medicineIds,
      sectionCodes: overlap.sectionCodes,
      claimScope: overlap.claimScope,
      entries: overlap.entries,
      preferredChunkId: overlap.preferredChunkId,
      sameLevelTie: overlap.sameLevelTie,
      tiedChunkIds: overlap.tiedChunkIds,
      preferredAuthorityLevel: overlap.preferredAuthorityLevel,
      authorityGap: overlap.authorityGap,
      numericDivergence: overlap.numericDivergence,
      numbersCompared: overlap.numbersCompared,
      conflictType: overlap.conflictType,
    })),
    diagnostics: {
      embeddingModel: result.diagnostics.embeddingModel,
      rerankerModel: result.diagnostics.rerankerModel,
      rerank: result.diagnostics.rerank,
      denseCandidates: result.diagnostics.denseCandidates,
      lexicalCandidates: result.diagnostics.lexicalCandidates,
      graph: result.diagnostics.graph,
      graphBuildId: result.diagnostics.graphBuildId,
      graphCandidates: result.diagnostics.graphCandidates,
      fusedCandidates: result.diagnostics.fusedCandidates,
      rerankedCandidates: result.diagnostics.rerankedCandidates,
      returnedChunks: result.diagnostics.returnedChunks,
      droppedForInjection: result.diagnostics.droppedForInjection,
      elapsedMs: result.diagnostics.elapsedMs,
      ...(result.diagnostics.estimatedContextTokens !== undefined
        ? { estimatedContextTokens: result.diagnostics.estimatedContextTokens }
        : {}),
      ...(result.diagnostics.contextTokenBudget !== undefined
        ? { contextTokenBudget: result.diagnostics.contextTokenBudget }
        : {}),
      ...(result.diagnostics.droppedForTokenBudget !== undefined
        ? { droppedForTokenBudget: result.diagnostics.droppedForTokenBudget }
        : {}),
      ...(result.diagnostics.authorityOverlapTotal !== undefined
        ? { authorityOverlapTotal: result.diagnostics.authorityOverlapTotal }
        : {}),
      ...(result.diagnostics.authorityOverlapTruncated !== undefined
        ? { authorityOverlapTruncated: result.diagnostics.authorityOverlapTruncated }
        : {}),
      ...(result.diagnostics.authorityOverlapLimit !== undefined
        ? { authorityOverlapLimit: result.diagnostics.authorityOverlapLimit }
        : {}),
      ...(result.diagnostics.authorityOverlapPoolSize !== undefined
        ? { authorityOverlapPoolSize: result.diagnostics.authorityOverlapPoolSize }
        : {}),
      expandedTerms: extra.expandedTerms ?? result.diagnostics.expandedTerms ?? [],
      ambiguousAliases: extra.ambiguousAliases ?? result.diagnostics.ambiguousAliases ?? [],
    },
  };
}

/**
 * Map the register result onto the wire contract.
 *
 * The disclaimer is attached here, server-side, rather than left to the model:
 * a register row that reaches the user without the "not a clinical
 * recommendation" boundary is the failure mode this whole route exists to
 * prevent.
 */
export function toRegistryWireResponse(
  result: RegistryLookupResult,
): RetrievalWireRegistryResponse {
  return {
    ok: true,
    wireVersion: RETRIEVAL_WIRE_VERSION,
    query: result.query,
    kind: result.kind,
    products: result.products.map((product) => ({
      registrationNumber: product.registrationNumber,
      brand: product.brand,
      dci: product.dci,
      dciCode: product.dciCode,
      form: product.form,
      dosage: product.dosage,
      pack: product.pack,
      schedule: product.schedule,
      holder: product.holder,
      holderCountry: product.holderCountry,
      productType: product.productType,
      registrationStatus: product.registrationStatus,
      withdrawalDate: product.withdrawalDate,
      withdrawalReason: product.withdrawalReason,
      shelfLife: product.shelfLife,
      isCombination: product.isCombination,
      inScope: product.inScope,
      medicineIds: product.medicineIds,
    })),
    total: result.total,
    truncated: result.truncated,
    includeWithdrawn: result.includeWithdrawn,
    disclaimer: result.disclaimer,
  };
}

/**
 * Map the Thesaurus result onto the wire contract.
 *
 * The foreign-source boundary and the "absence is not safety" rule are
 * attached here, server-side, so neither depends on the model remembering to
 * add it.
 */
export function toInteractionWireResponse(
  result: InteractionLookupResult,
): RetrievalWireInteractionResponse {
  return {
    ok: true,
    wireVersion: RETRIEVAL_WIRE_VERSION,
    a: result.a,
    b: result.b,
    interactions: result.interactions.map((entry) => ({
      pairKey: entry.pairKey,
      a: entry.a,
      b: entry.b,
      severity: entry.severity,
      severityRank: entry.severityRank,
      severityLabels: entry.severityLabels,
      riskText: entry.riskText,
      sourcePages: entry.sourcePages,
      sourceId: entry.sourceId,
      sourceUrl: entry.sourceUrl,
      edition: entry.edition,
      medicineIds: entry.medicineIds,
    })),
    total: result.total,
    truncated: result.truncated,
    disclaimer: result.disclaimer,
    absenceNotice: result.absenceNotice,
    noListedInteraction: result.noListedInteraction,
  };
}
