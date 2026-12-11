import "server-only";

export {
  createInteractionServiceFromEnv,
  createRegistryServiceFromEnv,
  createRetrievalServiceFromEnv,
} from "../composition/retrieval";
export { handleDocumentVersionsRequest } from "./document-versions-http";
export { handleRetrievalSearch } from "./http";
export { handleInteractionLookup } from "./interaction-http";
export { handleRegistryLookup } from "./registry-http";
export {
  InteractionError,
  isInteractionError,
  isRetrievalError,
  RegistryError,
  isRegistryError,
  RetrievalError,
  type InteractionLookupRequest,
  type InteractionLookupResult,
  type RegistryLookupRequest,
  type RegistryLookupResult,
  type RegistryProduct,
  type RegistryQueryKind,
  type RetrievalErrorCode,
  type RetrievalRequest,
  type RetrievalResult,
  type RetrievedChunk,
} from "@repo/services/retrieval";
