import { parseReasoningResponse, type ReasoningWireResponse } from "@repo/contracts";

import { signedInternalPost } from "./internal-request.ts";

/**
 * Client for the application's internal graph reasoning route.
 *
 * The reasoning service is behind `server-only` in the Next.js process, so the
 * harness cannot import it. The route signs the principal, loads evidence
 * server-side, validates the model answer, and returns a non-streaming
 * `validated: true` payload. The harness parser re-checks that boundary.
 */

const REASONING_PATH = "/api/reasoning/answer";

export interface ReasoningClientRequest {
  readonly question: string;
}

export async function reasonWithVerifiedGraphEvidence(
  principalId: string,
  input: ReasoningClientRequest,
): Promise<ReasoningWireResponse> {
  const payload = await signedInternalPost({
    path: REASONING_PATH,
    label: "Graph reasoning",
    principalId,
    payload: { question: input.question },
    timeoutMs: 30_000,
  });
  return parseReasoningResponse(payload);
}
