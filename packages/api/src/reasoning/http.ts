import "server-only";

import { REASONING_WIRE_VERSION } from "@repo/contracts";

import { createReasoningServiceFromEnv } from "../composition/reasoning";
import {
  asObject,
  boundedString,
  privateResponse,
  readSignedEnvelope,
  requirePrincipalId,
} from "../retrieval/envelope";
import type { ReasoningService } from "./service";

/**
 * Internal graph reasoning transport.
 *
 * The Eve harness signs the principal it resolved from its session and sends
 * one question. The route resolves every piece of evidence server-side; a
 * caller cannot supply a bundle, a citation, a URL, or a verdict. The response
 * is non-streaming and always carries `validated: true` or a deterministic
 * fallback.
 */

const MAX_QUESTION_CHARS = 512;

export interface ReasoningHandlerOptions {
  /** Injectable for tests; production uses the environment composition root. */
  readonly createService?: () => ReasoningService;
}

function parseEnvelope(value: Record<string, unknown>): {
  principalId: string;
  question: string;
} {
  const principalId = requirePrincipalId(value);
  const request = asObject(value.request);
  if (!request) throw new Error("request is required");
  const question = boundedString(request.question, "question", MAX_QUESTION_CHARS);
  return { principalId, question };
}

export async function handleReasoningAnswer(
  request: Request,
  options: ReasoningHandlerOptions = {},
): Promise<Response> {
  const envelope = await readSignedEnvelope(request);
  if (!envelope.ok) return envelope.response;

  let input: ReturnType<typeof parseEnvelope>;
  try {
    input = parseEnvelope(envelope.envelope);
  } catch (error) {
    return privateResponse(
      400,
      "invalid_reasoning_request",
      error instanceof Error ? error.message : "Invalid reasoning envelope.",
    );
  }

  try {
    const service = (options.createService ?? createReasoningServiceFromEnv)();
    const result = await service.answer({
      question: input.question,
      principalId: input.principalId,
    });
    return Response.json(
      {
        ok: true,
        wireVersion: REASONING_WIRE_VERSION,
        ...result,
      },
      {
        headers: { "Cache-Control": "private, no-store", Pragma: "no-cache" },
      },
    );
  } catch {
    // The service is responsible for turning every expected failure into a
    // validated fallback. Reaching this branch means the response could not be
    // constructed at all, so return no model text.
    console.error("[reasoning] answer failed");
    return privateResponse(500, "reasoning_failed", "Graph reasoning failed.");
  }
}
