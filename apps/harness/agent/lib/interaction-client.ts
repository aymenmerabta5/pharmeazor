import {
  parseRetrievalInteractionResponse,
  type RetrievalWireInteraction,
  type RetrievalWireInteractionResponse,
} from "@repo/contracts";

import { signedInternalPost } from "./internal-request.ts";

/**
 * Client for the application's internal Thesaurus interaction route.
 *
 * The interaction table is a deterministic SQL lookup, not a retrieval arm: it
 * answers "is this pair listed, at which constraint level" from rows. The wire
 * contract is owned by `@repo/contracts` and shared with the application, so
 * the two sides cannot drift.
 */

const INTERACTION_PATH = "/api/retrieval/interactions";

export type InteractionClientEntry = RetrievalWireInteraction;
export type InteractionClientResult = RetrievalWireInteractionResponse;

export interface InteractionClientRequest {
  readonly a: string;
  readonly b?: string;
  readonly limit?: number;
}

export async function lookupInteractions(
  principalId: string,
  input: InteractionClientRequest,
): Promise<InteractionClientResult> {
  const payload = await signedInternalPost({
    path: INTERACTION_PATH,
    label: "Thesaurus interaction lookup",
    principalId,
    payload: {
      a: input.a,
      ...(input.b === undefined ? {} : { b: input.b }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
    },
  });

  return parseRetrievalInteractionResponse(payload);
}
