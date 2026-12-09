/**
 * The evidence a web corpus answer is built from.
 *
 * The shared projection lives in `@repo/contracts` so the mobile surface reads
 * the same wire with the same rules. This adapter only walks the web message
 * shape: it scopes the turn, collects the searches that completed, and hands
 * their outputs to `agentEvidenceFromOutputs`.
 */

import {
  agentEvidenceFromOutputs,
  agentToolOutput,
  evidenceHasBlock,
  type AgentEvidence,
  type AgentEvidenceConflict,
  type AgentEvidenceConflictEntry,
  type AgentEvidenceDocument,
} from "@repo/contracts";
import type { AgentMessageLike } from "./model";

export { evidenceHasBlock };
export type {
  AgentEvidence,
  AgentEvidenceConflict,
  AgentEvidenceConflictEntry,
  AgentEvidenceDocument,
};
export type { AgentConflictType } from "@repo/contracts";

const SEARCH_TOOL_NAME = "search_medical_corpus";

/** The search calls a turn made, in order, from Eve's tool parts. */
function searchOutputs(messages: readonly AgentMessageLike[]): Record<string, unknown>[] {
  const outputs: Record<string, unknown>[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type !== "tool" || part.name !== SEARCH_TOOL_NAME) continue;
      if (part.state !== "completed") continue;
      const output = agentToolOutput(part.output);
      if (output) outputs.push(output);
    }
  }
  return outputs;
}

function lastUserText(messages: readonly AgentMessageLike[], beforeIndex: number): string | null {
  for (let index = beforeIndex - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user") continue;
    const content = message.parts
      .flatMap((part) => (part.type === "text" && part.text ? [part.text] : []))
      .join("\n")
      .trim();
    if (content) return content;
  }
  return null;
}

/**
 * Build the evidence panel for one assistant message.
 *
 * Returns null when the turn never searched the corpus, so a graph-reasoning
 * answer keeps its own source list instead of an empty panel.
 */
export function messageEvidence(
  messages: readonly AgentMessageLike[],
  messageId: string,
  answerText: string,
): AgentEvidence | null {
  const messageIndex = messages.findIndex((message) => message.id === messageId);
  const scoped = messageIndex >= 0 ? messages.slice(0, messageIndex + 1) : messages;
  // Only the current question's searches ground this answer. A passage from an
  // earlier turn is still cited history, but a number it happens to contain
  // must not validate a claim the current search did not return.
  let turnStart = 0;
  for (let index = scoped.length - 1; index >= 0; index -= 1) {
    if (scoped[index]?.role === "user") {
      turnStart = index;
      break;
    }
  }
  return agentEvidenceFromOutputs(
    searchOutputs(scoped.slice(turnStart)),
    answerText,
    lastUserText(messages, messageIndex),
  );
}
