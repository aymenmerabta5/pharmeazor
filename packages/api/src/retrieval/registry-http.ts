import "server-only";
import { RETRIEVAL_WIRE_VERSION } from "@repo/contracts";
import {
  REGISTRY_LIMITS,
  isRegistryError,
  type RegistryLookupRequest,
  type RegistryNameIndexEntry,
  type RegistryNameIndexRequest,
} from "@repo/services/retrieval";
import { createRegistryServiceFromEnv } from "../composition/retrieval";
import { asObject, privateResponse, readSignedEnvelope, requirePrincipalId } from "./envelope";
import { toRegistryWireResponse } from "./wire";

/**
 * Internal product-register transport.
 *
 * Same signed envelope as the search route, different question: this one
 * answers "is this product registered, on which schedule, by whom" from the
 * register tables. It is deliberately not a retrieval route — no embedding
 * server, no reranker, no similarity — so a register question still answers
 * while the models are down.
 *
 * The principal is required and verified but does not narrow the rows: the
 * register is public regulatory data. It is checked so an unauthenticated
 * caller cannot use this route as an open proxy.
 */

const MAX_QUERY_CHARS = REGISTRY_LIMITS.maxQueryChars;

type ParsedRegistryEnvelope =
  | { readonly mode: "lookup"; readonly input: RegistryLookupRequest }
  | { readonly mode: "name_index"; readonly input: RegistryNameIndexRequest };

function parseEnvelope(value: Record<string, unknown>): ParsedRegistryEnvelope {
  requirePrincipalId(value);

  const request = asObject(value.request);
  if (!request) throw new Error("request is required");

  const includeWithdrawn = request.includeWithdrawn;
  if (includeWithdrawn !== undefined && typeof includeWithdrawn !== "boolean") {
    throw new Error("request.includeWithdrawn must be a boolean");
  }

  const limit = request.limit;
  if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit))) {
    throw new Error("request.limit must be an integer");
  }

  // Candidate-generation mode: the bounded slim name index, no query. The
  // caller resolves over the full index locally; full rows are loaded by
  // registration number through the ordinary lookup kinds below.
  if (request.nameIndex === true) {
    return {
      mode: "name_index",
      input: {
        ...(includeWithdrawn === undefined ? {} : { includeWithdrawn }),
        ...(limit === undefined ? {} : { limit }),
      },
    };
  }
  if (request.nameIndex !== undefined && request.nameIndex !== false) {
    throw new Error("request.nameIndex must be a boolean");
  }

  if (typeof request.query !== "string") throw new Error("request.query must be a string");
  const query = request.query.trim();
  if (query.length === 0 || query.length > MAX_QUERY_CHARS) {
    throw new Error(`request.query must be 1-${MAX_QUERY_CHARS} characters`);
  }

  const kind = request.kind;
  if (
    kind !== undefined &&
    kind !== "auto" &&
    kind !== "brand" &&
    kind !== "substance" &&
    kind !== "registration"
  ) {
    throw new Error("request.kind must be auto, brand, substance, or registration");
  }

  const offset = request.offset;
  if (offset !== undefined && (typeof offset !== "number" || !Number.isInteger(offset))) {
    throw new Error("request.offset must be an integer");
  }

  return {
    mode: "lookup",
    input: {
      query,
      ...(kind === undefined ? {} : { kind }),
      ...(limit === undefined ? {} : { limit }),
      ...(offset === undefined ? {} : { offset }),
      ...(includeWithdrawn === undefined ? {} : { includeWithdrawn }),
    },
  };
}

/**
 * Map one slim name-index entry onto the wire product shape. Full-row-only
 * fields are null/empty: an index row is candidate-generation data and must
 * never read as a full register row.
 */
function nameIndexWireProduct(entry: RegistryNameIndexEntry) {
  return {
    registrationNumber: entry.registrationNumber,
    brand: entry.brand,
    dci: entry.dci,
    dciCode: entry.dciCode,
    form: entry.form,
    dosage: entry.dosage,
    pack: null,
    schedule: null,
    holder: null,
    holderCountry: null,
    productType: null,
    registrationStatus: entry.registrationStatus,
    withdrawalDate: null,
    withdrawalReason: null,
    shelfLife: null,
    isCombination: false,
    inScope: false,
    medicineIds: [],
  };
}

/**
 * POST /api/retrieval/registry
 *
 * Internal, server-to-server only.
 */
export async function handleRegistryLookup(request: Request): Promise<Response> {
  const envelope = await readSignedEnvelope(request);
  if (!envelope.ok) return envelope.response;

  let parsed: ParsedRegistryEnvelope;
  try {
    parsed = parseEnvelope(envelope.envelope);
  } catch (error) {
    return privateResponse(
      400,
      "invalid_registry_request",
      error instanceof Error ? error.message : "Invalid registry envelope.",
    );
  }

  try {
    const service = createRegistryServiceFromEnv();
    if (parsed.mode === "name_index") {
      const index = await service.listNameIndex(parsed.input);
      return Response.json(
        {
          ok: true,
          wireVersion: RETRIEVAL_WIRE_VERSION,
          query: "",
          kind: "name_index",
          products: index.entries.map(nameIndexWireProduct),
          total: index.total,
          truncated: index.truncated,
          includeWithdrawn: index.includeWithdrawn,
          disclaimer: index.disclaimer,
        },
        { headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" } },
      );
    }
    const result = await service.lookup(parsed.input);
    return Response.json(toRegistryWireResponse(result), {
      headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" },
    });
  } catch (error) {
    if (isRegistryError(error)) {
      const status = error.code === "REGISTRY_INVALID_REQUEST" ? 400 : 503;
      return privateResponse(status, error.code, error.message);
    }
    console.error("[retrieval] registry lookup failed", error);
    return privateResponse(500, "registry_failed", "Product register lookup failed.");
  }
}
