/**
 * The evidence a mobile corpus answer is built from.
 *
 * The projection itself lives in `@repo/contracts`, so the two surfaces read
 * the same retrieval wire with the same rules. This adapter only walks Eve's
 * trace: it collects the completed corpus searches of one turn and hands their
 * outputs to the shared model.
 */

import {
  agentEvidenceFromOutputs,
  agentToolOutput,
  evidenceHasBlock,
  type AgentEvidence,
} from "@repo/contracts";
import type { EveTraceEntry } from "@/lib/eve-protocol";

export { evidenceHasBlock };
export type { AgentEvidence };

const SEARCH_TOOL_NAME = "search_medical_corpus";

/** The corpus searches a turn made, in order, from Eve's trace entries. */
export function evidenceFromTrace(
  entries: readonly EveTraceEntry[],
  answerText: string,
  question: string | null,
): AgentEvidence | null {
  const outputs: Record<string, unknown>[] = [];
  for (const entry of entries) {
    if (entry.type !== "call") continue;
    if (entry.kind !== "tool" || entry.name !== SEARCH_TOOL_NAME) continue;
    if (entry.state !== "completed") continue;
    const output = agentToolOutput(entry.output);
    if (output) outputs.push(output);
  }
  return agentEvidenceFromOutputs(outputs, answerText, question);
}
