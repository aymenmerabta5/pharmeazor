import "server-only";
import {
  INTERACTION_LIMITS,
  isInteractionError,
  type InteractionLookupRequest,
} from "@repo/services/retrieval";
import { createInteractionServiceFromEnv } from "../composition/retrieval";
import { asObject, privateResponse, readSignedEnvelope, requirePrincipalId } from "./envelope";
import { toInteractionWireResponse } from "./wire";

/**
 * Internal Thesaurus interaction transport.
 *
 * Same signed envelope as the search and register routes, different question:
 * this one answers "is this pair listed, at which constraint level, with what
 * risk text" from the interaction table. It is deliberately not a retrieval
 * route - no embedding server, no reranker - so an interaction question still
 * answers while the models are down.
 *
 * The principal is required and verified but does not narrow the rows: the
 * Thesaurus is public reference data. It is checked so an unauthenticated
 * caller cannot use this route as an open proxy.
 */

const MAX_QUERY_CHARS = INTERACTION_LIMITS.maxQueryChars;

function parseName(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`${field} must be a string`);
  const name = value.trim();
  if (name.length === 0 || name.length > MAX_QUERY_CHARS) {
    throw new Error(`${field} must be 1-${MAX_QUERY_CHARS} characters`);
  }
  return name;
}

function parseEnvelope(value: Record<string, unknown>): InteractionLookupRequest {
  requirePrincipalId(value);

  const request = asObject(value.request);
  if (!request) throw new Error("request is required");

  const a = parseName(request.a, "request.a");
  const b = request.b === undefined ? undefined : parseName(request.b, "request.b");

  const limit = request.limit;
  if (limit !== undefined && (typeof limit !== "number" || !Number.isInteger(limit))) {
    throw new Error("request.limit must be an integer");
  }

  return {
    a,
    ...(b === undefined ? {} : { b }),
    ...(limit === undefined ? {} : { limit }),
  };
}

/**
 * POST /api/retrieval/interactions
 *
 * Internal, server-to-server only.
 */
export async function handleInteractionLookup(request: Request): Promise<Response> {
  const envelope = await readSignedEnvelope(request);
  if (!envelope.ok) return envelope.response;

  let input: InteractionLookupRequest;
  try {
    input = parseEnvelope(envelope.envelope);
  } catch (error) {
    return privateResponse(
      400,
      "invalid_interaction_request",
      error instanceof Error ? error.message : "Invalid interaction envelope.",
    );
  }

  try {
    const service = createInteractionServiceFromEnv();
    const result = await service.lookup(input);
    return Response.json(toInteractionWireResponse(result), {
      headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" },
    });
  } catch (error) {
    if (isInteractionError(error)) {
      const status = error.code === "INTERACTION_INVALID_REQUEST" ? 400 : 503;
      return privateResponse(status, error.code, error.message);
    }
    console.error("[retrieval] interaction lookup failed", error);
    return privateResponse(500, "interaction_failed", "Interaction lookup failed.");
  }
}
