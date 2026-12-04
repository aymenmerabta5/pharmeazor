import { handleReasoningAnswer } from "@repo/api/reasoning";

/**
 * Internal server-to-server graph reasoning transport for the Eve harness.
 *
 * The harness signs the body with `EVE_INTERNAL_AUTH_SECRET`; this route never
 * serves browser traffic and resolves all evidence server-side. The response is
 * non-streaming so the model answer can be validated before it is returned.
 */
export async function POST(request: Request): Promise<Response> {
  return await handleReasoningAnswer(request);
}
