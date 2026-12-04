import { z } from "zod";

import { REASONING_VERDICTS } from "@repo/contracts";

/**
 * Strict schema for the untrusted model answer.
 *
 * `strictObject` rejects undeclared fields, every field is required, and the
 * caller still has to run the semantic citation/identity checks in
 * `output.ts`. Schema validity alone is not enough to display an answer.
 */
export const reasoningModelOutputSchema = z.strictObject({
  answer: z.string().trim().min(1).max(8_000),
  explanation: z.string().trim().min(1).max(8_000),
  citations: z.array(z.string().trim().min(1).max(256)).max(80),
  sourceUrls: z.array(z.string().trim().min(1).max(2_048)).max(40),
  claims: z
    .array(
      z.strictObject({
        text: z.string().trim().min(1).max(2_000),
        citationIds: z.array(z.string().trim().min(1).max(256)).min(1).max(40),
      }),
    )
    .max(60),
  relationships: z
    .array(
      z.strictObject({
        type: z.string().trim().min(1).max(64),
        from: z.string().trim().min(1).max(512),
        to: z.string().trim().min(1).max(512),
      }),
    )
    .max(60),
  limitations: z.array(z.string().trim().min(1).max(2_000)).max(30),
  conflictStatus: z.enum(["none", "reported"]),
  conflictClaimIds: z.array(z.string().trim().min(1).max(256)).max(40),
  confidence: z.enum(["high", "medium", "low"]),
  verdict: z.enum(REASONING_VERDICTS),
});

export type ReasoningModelOutput = z.infer<typeof reasoningModelOutputSchema>;

const MAX_MODEL_JSON_CHARS = 32_000;

/**
 * Parse the model's JSON body.
 *
 * A single JSON object is required. One fenced JSON block is accepted because
 * it is still a complete object; surrounding prose is not, because accepting
 * it would make it impossible to tell where the structured answer ends.
 */
export function parseModelJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_MODEL_JSON_CHARS) {
    throw new Error("Model response is empty or too large");
  }
  let candidate = trimmed;
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/iu.exec(trimmed);
  if (fence?.[1]) candidate = fence[1].trim();
  return JSON.parse(candidate) as unknown;
}

export type ParsedModelOutput =
  | { readonly ok: true; readonly output: ReasoningModelOutput }
  | { readonly ok: false; readonly issues: readonly string[] };

export function parseReasoningModelOutput(raw: unknown): ParsedModelOutput {
  const parsed = reasoningModelOutputSchema.safeParse(raw);
  if (parsed.success) return { ok: true, output: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.slice(0, 8).map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "<root>";
      return `${path}: ${issue.message}`;
    }),
  };
}
