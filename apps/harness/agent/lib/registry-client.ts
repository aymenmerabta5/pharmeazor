import {
  parseRetrievalRegistryResponse,
  type RetrievalWireRegistryProduct,
  type RetrievalWireRegistryResponse,
} from "@repo/contracts";

import { signedInternalPost } from "./internal-request.ts";

/**
 * Client for the application's internal product-register route.
 *
 * The register is a deterministic SQL lookup, not a retrieval arm: it answers
 * registration status, dispensing schedule, holder and withdrawal, which
 * similarity search cannot answer reliably. The wire contract is owned by
 * `@repo/contracts` and shared with the application, so the two sides cannot
 * drift.
 */

const REGISTRY_PATH = "/api/retrieval/registry";

export type RegistryClientProduct = RetrievalWireRegistryProduct;
export type RegistryClientResult = RetrievalWireRegistryResponse;

export interface RegistryClientRequest {
  readonly query: string;
  readonly kind?: "auto" | "brand" | "substance" | "registration";
  readonly limit?: number;
  /** Zero-based row offset; the server page size stays capped per request. */
  readonly offset?: number;
  readonly includeWithdrawn?: boolean;
}

export async function lookupProductRegister(
  principalId: string,
  input: RegistryClientRequest,
): Promise<RegistryClientResult> {
  const payload = await signedInternalPost({
    path: REGISTRY_PATH,
    label: "Product register lookup",
    principalId,
    payload: {
      query: input.query,
      ...(input.kind === undefined ? {} : { kind: input.kind }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
      ...(input.offset === undefined ? {} : { offset: input.offset }),
      ...(input.includeWithdrawn === undefined ? {} : { includeWithdrawn: input.includeWithdrawn }),
    },
  });

  return parseRetrievalRegistryResponse(payload);
}

export interface RegistryNameIndexClientRequest {
  readonly includeWithdrawn?: boolean;
  /** Server-bounded; omit to take the server name-index cap. */
  readonly limit?: number;
}

/**
 * Fetch the bounded slim register name index used for candidate generation.
 *
 * The index rides the same route and wire shape as a product lookup (slim
 * entries arrive as products with the full-row-only fields null) so the two
 * sides cannot drift. Callers resolve over the full index locally and load
 * full rows by registration number afterwards; the index rows themselves are
 * never presented as full register rows.
 */
export async function fetchRegistryNameIndex(
  principalId: string,
  input: RegistryNameIndexClientRequest = {},
): Promise<RegistryClientResult> {
  const payload = await signedInternalPost({
    path: REGISTRY_PATH,
    label: "Product register name index",
    principalId,
    payload: {
      nameIndex: true,
      ...(input.includeWithdrawn === undefined ? {} : { includeWithdrawn: input.includeWithdrawn }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
    },
  });

  return parseRetrievalRegistryResponse(payload);
}
