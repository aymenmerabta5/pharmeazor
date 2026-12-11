import "server-only";

export type {
  GraphRetrievalStatus,
  InteractionEntry,
  InteractionLookupInput,
  InteractionPage,
  InteractionSeverity,
  RankedCandidate,
  RegistryLookupInput,
  RegistryPage,
  RegistryProduct,
  RegistryQueryKind,
  RerankStatus,
  RetrievalArmTrace,
  RetrievalCandidate,
  RetrievalCandidateTrace,
  RetrievalCitation,
  RetrievalDiagnostics,
  RetrievalFilter,
  RetrievalPrincipal,
  RetrievalRequest,
  RetrievalResult,
  RetrievalScores,
  RetrievalTimings,
  RetrievedAuthority,
  RetrievedChunk,
} from "./contracts";
export { RetrievalError, isRetrievalError, type RetrievalErrorCode } from "./errors";
export {
  AUTHORITY_OVERLAP_DEFAULT_LIMIT,
  AUTHORITY_PRECEDENCE,
  CONFLICT_TYPES,
  authorityDescriptor,
  authorityLabel,
  claimScopeForSource,
  classifyConflict,
  compareAuthority,
  findAuthorityOverlapReport,
  findAuthorityOverlaps,
  isConflictType,
  isOfficialAuthority,
  numericClaims,
  resolveAuthorityOverlapLimit,
  type AuthorityDescriptor,
  type AuthorityOverlap,
  type AuthorityOverlapEntry,
  type AuthorityOverlapInput,
  type ClaimScope,
  type ConflictType,
} from "./authority";
export {
  DEFAULT_RRF_K,
  fuseRankedLists,
  type FusedCandidate,
  type RankedList,
  type RetrievalArm,
} from "./fusion";
export {
  BASELINE_FUSION_POLICY,
  FUSION_STRATEGIES,
  describeFusionPolicy,
  fuseWithPolicy,
  resolveFusionPolicy,
  type FusionPolicy,
  type FusionStrategy,
  type FusionWeights,
  type PolicyInputList,
} from "./fusion-policy";
export {
  MAX_ALIAS_TOKENS,
  MAX_AMBIGUOUS_ALIASES,
  MAX_EXPANDED_TERMS,
  aliasCandidateKeys,
  expandQueryTerms,
  type QueryExpansion,
} from "./expand";
export type { AliasMatch, AliasPort, InteractionPort, RegistryPort } from "./ports";
export {
  INTERACTION_ABSENCE_NOTICE,
  INTERACTION_DISCLAIMER,
  INTERACTION_LIMITS,
  InteractionError,
  createInteractionService,
  foldInteractionText,
  isInteractionError,
  normalizeInteractionRequest,
  type InteractionLookupRequest,
  type InteractionLookupResult,
  type InteractionService,
  type InteractionServiceDependencies,
} from "./interactions";
export {
  hasArabicScript,
  planQueryVariants,
  type QueryPlan,
  type QueryVariant,
} from "./multilingual";
export {
  REGISTRY_DISCLAIMER,
  REGISTRY_LIMITS,
  RegistryError,
  compactRegistryText,
  createRegistryService,
  foldRegistryText,
  isRegistryError,
  normalizeRegistryRequest,
  type RegistryLookupRequest,
  type RegistryLookupResult,
  type RegistryService,
  type RegistryServiceDependencies,
} from "./registry";
export { hnswEfSearch, normalizeRetrievalRequest, RETRIEVAL_LIMITS } from "./policy";
export {
  applySectionIntent,
  detectSectionIntent,
  isRegisterChunk,
  isRegisterSection,
  isRegisterSections,
  type SectionIntent,
  type SectionIntentChunk,
  type SectionIntentOrdering,
} from "./section-intent";
export {
  LEXICAL_TOKENIZER_VERSION,
  lexicalDocumentLength,
  queryTerms,
  termFrequencies,
  tokenizeForLexical,
} from "./tokenize";
export type {
  DenseSearchInput,
  EmbeddingPort,
  GraphRetrievalInput,
  GraphRetrievalOutcome,
  GraphRetrievalPort,
  LexicalSearchInput,
  RerankInput,
  RerankPort,
  RerankResult,
  RetrievalIndexPort,
} from "./ports";
export {
  createRetrievalService,
  type RetrievalService,
  type RetrievalServiceDependencies,
  type SearchOptions,
} from "./retrieval.service";
