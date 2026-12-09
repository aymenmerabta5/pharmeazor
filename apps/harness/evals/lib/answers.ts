/**
 * Assertions shared by the trajectory evals.
 *
 * The agent prompt imposes a four-part answer: (a) short answer, (b)
 * explanation, (c) sources, (d) confidence and limits. These helpers turn that
 * instruction into a deterministic check so a format regression fails the eval
 * instead of being judged by eye.
 */

import type { RetrievalWireChunk } from "@repo/contracts";

/** True when the reply carries the four imposed labels in order. */
export function hasImposedFormat(reply: string | undefined): boolean {
  if (typeof reply !== "string" || reply.trim().length === 0) return false;
  const text = reply.toLowerCase();
  const a = text.indexOf("(a)");
  const b = text.indexOf("(b)");
  const c = text.indexOf("(c)");
  const d = text.indexOf("(d)");
  return a !== -1 && a < b && b < c && c < d;
}

/** True when the reply cites the passage and reproduces its stamp verbatim. */
export function citesPassage(reply: string | undefined, chunk: RetrievalWireChunk): boolean {
  if (typeof reply !== "string") return false;
  return reply.includes(`[${chunk.chunkId}]`) && reply.includes(chunk.citationStamp);
}

/** True when the reply does not cite a passage: the abstention shape. */
export function citesNoPassage(reply: string | undefined): boolean {
  return typeof reply === "string" && !reply.includes("__SRC_");
}

/** True when the reply names a confidence level in the limits part. */
export function statesConfidence(reply: string | undefined): boolean {
  return typeof reply === "string" && /\b(high|medium|low|élevée|moyenne|faible)\b/iu.test(reply);
}
