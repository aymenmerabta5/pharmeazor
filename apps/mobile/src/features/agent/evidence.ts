/**
 * The evidence a mobile corpus answer is built from.
 *
 * The projection itself lives in `@repo/contracts`, so the two surfaces read
 * the same retrieval wire with the same rules. This adapter only walks Eve's
 * trace: it collects the evidence tools of one turn and hands their outputs to
 * the shared model.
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
const REGISTRY_TOOL_NAME = "lookup_algerian_registry";
const INTERACTION_TOOL_NAME = "check_interaction";

/** The completed calls of one named tool, in order, from Eve's trace entries. */
function toolOutputs(entries: readonly EveTraceEntry[], name: string): Record<string, unknown>[] {
  const outputs: Record<string, unknown>[] = [];
  for (const entry of entries) {
    if (entry.type !== "call") continue;
    if (entry.kind !== "tool" || entry.name !== name) continue;
    if (entry.state !== "completed") continue;
    const output = agentToolOutput(entry.output);
    if (output) outputs.push(output);
  }
  return outputs;
}

export function evidenceFromTrace(
  entries: readonly EveTraceEntry[],
  answerText: string,
  question: string | null,
): AgentEvidence | null {
  return agentEvidenceFromOutputs(toolOutputs(entries, SEARCH_TOOL_NAME), answerText, question, {
    registries: toolOutputs(entries, REGISTRY_TOOL_NAME),
    interactions: toolOutputs(entries, INTERACTION_TOOL_NAME),
  });
}
