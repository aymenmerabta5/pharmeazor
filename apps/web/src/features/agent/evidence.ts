/**
 * The evidence a web corpus answer is built from.
 *
 * The shared projection lives in `@repo/contracts` so the mobile surface reads
 * the same wire with the same rules. This adapter only walks the web message
 * shape: it scopes the turn, collects the evidence tools that completed, and
 * hands their outputs to the shared model.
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
const REGISTRY_TOOL_NAME = "lookup_algerian_registry";
const INTERACTION_TOOL_NAME = "check_interaction";
const PRESCRIPTION_TOOL_NAME = "review_prescription";
const REASONING_TOOL_NAME = "reason_with_verified_evidence";

/** The completed calls of one named tool, in order, from Eve's tool parts. */
function toolOutputs(
  messages: readonly AgentMessageLike[],
  name: string,
): Record<string, unknown>[] {
  const outputs: Record<string, unknown>[] = [];
  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type !== "tool" || part.name !== name) continue;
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

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function pageNumbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const pages = value.filter(
    (entry): entry is number => typeof entry === "number" && Number.isInteger(entry) && entry > 0,
  );
  return [...new Set(pages)].sort((left, right) => left - right);
}

function rankOf(row: Record<string, unknown>): number {
  return typeof row.severityRank === "number" ? row.severityRank : 5;
}

/**
 * Project a prescription-review output onto the interaction lookups the alert
 * surface already renders.
 *
 * A review reports one entry per pair, including pairs where the Thesaurus
 * listed nothing, so both the warning rows and the absence block are built
 * without inventing a second UI block. Pairs with rows come first so the shared
 * evidence cap keeps warnings, not the first lines of the list.
 */
export function prescriptionInteractionOutputs(
  outputs: readonly Record<string, unknown>[],
): Record<string, unknown>[] {
  const lookups: Record<string, unknown>[] = [];
  for (const output of outputs) {
    if (output.ok !== true) continue;
    const disclaimer = text(output.disclaimer) ?? "";
    const absenceNotice = text(output.absenceNotice) ?? "";

    const alertsByPair = new Map<number, Record<string, unknown>[]>();
    for (const raw of Array.isArray(output.alerts) ? output.alerts : []) {
      const alert = agentToolOutput(raw);
      if (!alert || typeof alert.pairIndex !== "number") continue;
      const row = {
        pairKey: text(alert.pairKey),
        a: text(alert.aLabel),
        b: text(alert.bLabel),
        severity: text(alert.severity),
        severityRank: alert.severityRank,
        severityLabels: Array.isArray(alert.severityLabels)
          ? alert.severityLabels.filter((value): value is string => typeof value === "string")
          : [],
        riskText: text(alert.passage),
        sourcePages: pageNumbers(alert.sourcePages),
        sourceId: text(alert.sourceId),
        sourceUrl: text(alert.sourceUrl),
        edition: text(alert.edition),
      };
      const rows = alertsByPair.get(alert.pairIndex) ?? [];
      rows.push(row);
      alertsByPair.set(alert.pairIndex, rows);
    }

    for (const raw of Array.isArray(output.pairs) ? output.pairs : []) {
      const pair = agentToolOutput(raw);
      if (!pair) continue;
      const index = typeof pair.index === "number" ? pair.index : -1;
      const a = text(pair.thesaurusA);
      const b = text(pair.thesaurusB);
      if (!a || !b) continue;
      const rows = (alertsByPair.get(index) ?? []).sort(
        (left, right) => rankOf(left) - rankOf(right),
      );
      const noListedInteraction = pair.noListedInteraction === true;
      if (rows.length === 0 && !noListedInteraction) continue;
      lookups.push({
        a,
        b,
        interactions: rows.slice(0, 8),
        total: typeof pair.total === "number" ? pair.total : rows.length,
        truncated: pair.truncated === true,
        disclaimer,
        absenceNotice,
        noListedInteraction: rows.length === 0,
      });
    }
  }
  return lookups.sort(
    (left, right) =>
      Number((left.interactions as unknown[]).length === 0) -
      Number((right.interactions as unknown[]).length === 0),
  );
}

/**
 * Build the evidence panel for one assistant message.
 *
 * Returns null when the turn used none of the evidence tools, so a
 * graph-reasoning answer keeps its own source list instead of an empty panel.
 */
export function messageEvidence(
  messages: readonly AgentMessageLike[],
  messageId: string,
  answerText: string,
): AgentEvidence | null {
  const messageIndex = messages.findIndex((message) => message.id === messageId);
  const scoped = messageIndex >= 0 ? messages.slice(0, messageIndex + 1) : messages;
  // Only the current question's calls ground this answer. A passage from an
  // earlier turn is still cited history, but a number it happens to contain
  // must not validate a claim the current search did not return.
  let turnStart = 0;
  for (let index = scoped.length - 1; index >= 0; index -= 1) {
    if (scoped[index]?.role === "user") {
      turnStart = index;
      break;
    }
  }
  const turn = scoped.slice(turnStart);
  return agentEvidenceFromOutputs(
    toolOutputs(turn, SEARCH_TOOL_NAME),
    answerText,
    lastUserText(messages, messageIndex),
    {
      registries: toolOutputs(turn, REGISTRY_TOOL_NAME),
      interactions: [
        ...toolOutputs(turn, INTERACTION_TOOL_NAME),
        ...prescriptionInteractionOutputs(toolOutputs(turn, PRESCRIPTION_TOOL_NAME)),
      ],
      reasoning: toolOutputs(turn, REASONING_TOOL_NAME),
    },
  );
}
