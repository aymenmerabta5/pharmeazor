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
const PRESCRIPTION_TOOL_NAME = "review_prescription";
const REASONING_TOOL_NAME = "reason_with_verified_evidence";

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

export function evidenceFromTrace(
  entries: readonly EveTraceEntry[],
  answerText: string,
  question: string | null,
): AgentEvidence | null {
  return agentEvidenceFromOutputs(toolOutputs(entries, SEARCH_TOOL_NAME), answerText, question, {
    registries: toolOutputs(entries, REGISTRY_TOOL_NAME),
    interactions: [
      ...toolOutputs(entries, INTERACTION_TOOL_NAME),
      ...prescriptionInteractionOutputs(toolOutputs(entries, PRESCRIPTION_TOOL_NAME)),
    ],
    reasoning: toolOutputs(entries, REASONING_TOOL_NAME),
  });
}
