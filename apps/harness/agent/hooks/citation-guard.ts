import { defineState } from "eve/context";
import { call, deliveries, delivery, reply, type Cause, type SessionView } from "eve/events";
import { defineHook } from "eve/hooks";
import { toolResultFrom } from "eve/tools";

import {
  numericClaimSet,
  stripCitationReferences,
  unsupportedNumericClaims,
  validateCitations,
  type ReasoningWireResponse,
} from "@repo/contracts";
import type { DoseResult } from "@repo/modules/clinical";

import calculateDose from "../tools/calculate_dose.ts";
import reasonWithVerifiedEvidence from "../tools/reason_with_verified_evidence.ts";
import searchMedicalCorpus from "../tools/search_medical_corpus.ts";

/**
 * Enforce grounding on the conversational retrieval path.
 *
 * The model is asked to cite only chunk ids returned by
 * `search_medical_corpus` and to state only numbers those passages contain,
 * but a prompt is not a boundary. This hook records what the tool actually
 * returned in the current turn, then checks the finished reply against it:
 * a cited id the tool never returned, and a clinical number no retrieved
 * passage states, are both grounding failures.
 *
 * A failure gets exactly one corrective continuation. The corrective turn is
 * recognized by the delivery's `hook` source, so a second failure is reported
 * and left alone instead of looping. The two rules share that one
 * continuation: two independent corrections could rewrite the answer twice.
 *
 * This is not a "show your steps" hook. Tool calls and activity already reach
 * the UI through the Eve stream; the only thing added here is the hard rule
 * from `docs/RETRIEVAL.md`: a citation to a passage that was never retrieved
 * fails, and so does a number the evidence does not carry.
 */

const HOOK_NAME = "citation-guard";
const MAX_REPORTED = 8;

interface CitationGuardState {
  /** True when this turn was started by this hook's corrective continuation. */
  readonly correctiveTurn: boolean;
  /** True once `search_medical_corpus` ran this turn, even with zero chunks. */
  readonly sawCorpusSearch: boolean;
  /** Chunk ids returned by `search_medical_corpus` in this turn. */
  readonly retrievedChunkIds: readonly string[];
  /** Every number the returned passages and their stamps state. */
  readonly retrievedNumbers: readonly string[];
  /**
   * True when the previous turn queued this hook's continuation. The next
   * turn is the corrective turn even if its cause does not name the hook, so
   * a single failure cannot trigger a second continuation.
   */
  readonly continuationQueued: boolean;
}

const guard = defineState<CitationGuardState>("pharmeazor.citation-guard", () => ({
  correctiveTurn: false,
  sawCorpusSearch: false,
  retrievedChunkIds: [],
  retrievedNumbers: [],
  continuationQueued: false,
}));

/** A turn caused by this hook's continuation carries its name on the delivery. */
function startedByThisHook(view: SessionView, cause: Cause | undefined): boolean {
  if (!cause) return false;
  // A hook-cancelled or hook-started turn may name the hook directly.
  if ("hook" in cause) return cause.hook === HOOK_NAME;
  if (!("deliveryId" in cause)) return false;
  const source = delivery(view, cause.deliveryId)?.source;
  return source !== undefined && "hook" in source && source.hook === HOOK_NAME;
}

/** The user's own words for the turn: a number the question stated is grounded. */
function questionNumbers(view: SessionView, turnId: string): string[] {
  const texts: string[] = [];
  for (const entry of deliveries(view, { turnId })) {
    for (const part of entry.parts ?? []) {
      if (part.kind === "text") texts.push(part.text);
    }
  }
  return [...numericClaimSet(texts)];
}

/**
 * The numbers a successful dose calculation produced.
 *
 * `calculate_dose` is the only place the agent is allowed to multiply, so its
 * exact result is evidence in the same sense a retrieved passage is. Treating
 * it as prose would reject the computed total precisely when the tool did its
 * job: the passage states `15 mg/kg`, the tool states `300 mg`, and the answer
 * must be allowed to quote both.
 */
function doseNumbers(result: DoseResult): string[] {
  if (!result.ok) return [...numericClaimSet([result.message])];
  const quantities = [
    result.perDose,
    result.uncappedPerDose,
    result.maxDose,
    result.perDay,
    result.volumePerDose,
    result.verification?.stated,
    result.verification?.computed,
    result.verification?.difference,
  ]
    .filter(
      (quantity): quantity is { readonly value: string; readonly unit: string } =>
        quantity !== null && quantity !== undefined,
    )
    .flatMap((quantity) => [quantity.value, `${quantity.value} ${quantity.unit}`]);
  return [...numericClaimSet([result.weightKg, result.dosePerKg, ...quantities, ...result.steps])];
}

/**
 * The numbers a validated graph answer is allowed to state.
 *
 * The reasoning service has already checked every numeric claim in `answer`
 * against its evidence bundle before returning `validated: true`. Re-checking
 * that answer against corpus passages would flag a graph id such as `C09CA01`
 * or a register date that the corpus never carried, so the validated numbers
 * join the allowed set as a whole.
 */
function reasoningNumbers(result: ReasoningWireResponse): string[] {
  return [
    ...numericClaimSet([
      result.answer,
      result.explanation,
      ...result.citations.map((citation) => citation.label),
      ...result.sourceUrls,
      ...result.limitations,
    ]),
  ];
}

function listed(values: readonly string[], format: (value: string) => string): string {
  const shown = values.slice(0, MAX_REPORTED).map(format).join(", ");
  const omitted = values.length - MAX_REPORTED;
  return omitted > 0 ? `${shown} (+${omitted} more)` : shown;
}

export default defineHook({
  events: {
    "turn.started"(event, ctx) {
      const correctiveTurn =
        startedByThisHook(ctx.view, event.data.cause) || guard.get().continuationQueued;
      guard.update((current) => ({
        correctiveTurn,
        // A corrective turn keeps the evidence from the turn it corrects: the
        // model still sees the tool result in its conversation history. A new
        // user turn starts with a clean candidate set.
        sawCorpusSearch: correctiveTurn ? current.sawCorpusSearch : false,
        retrievedChunkIds: correctiveTurn ? current.retrievedChunkIds : [],
        retrievedNumbers: correctiveTurn ? current.retrievedNumbers : [],
        // The flag covers exactly the next turn; a later turn clears it.
        continuationQueued: false,
      }));
    },

    "call.settled"(event, ctx) {
      const settled = call(ctx.view, event.data.callId);
      const result = toolResultFrom(settled, searchMedicalCorpus);
      if (result) {
        const chunkIds = result.output.chunks.map((chunk) => chunk.chunkId);
        // The stamp belongs to the passage: the model is required to copy it
        // verbatim, so its dates must count as grounded evidence too.
        const numbers = numericClaimSet(
          result.output.chunks.flatMap((chunk) => [
            chunk.content,
            chunk.citationStamp,
            chunk.title,
            chunk.sectionHeading,
            chunk.sourceName,
            chunk.publicationDate,
            chunk.collectedAt,
            chunk.extractedAt,
          ]),
        );
        guard.update((current) => ({
          ...current,
          // Record the search itself: an empty result means any corpus-shaped
          // citation in the answer is invented, not merely unverifiable.
          sawCorpusSearch: true,
          retrievedChunkIds: [...new Set([...current.retrievedChunkIds, ...chunkIds])],
          retrievedNumbers: [...new Set([...current.retrievedNumbers, ...numbers])],
        }));
      }

      // A deterministic tool result is evidence too. The dose tool owns the
      // arithmetic the model is forbidden to do itself, and the reasoning tool
      // returns an answer already validated against the graph bundle.
      const dose = toolResultFrom(settled, calculateDose);
      if (dose) {
        guard.update((current) => ({
          ...current,
          retrievedNumbers: [
            ...new Set([...current.retrievedNumbers, ...doseNumbers(dose.output)]),
          ],
        }));
      }
      const reasoning = toolResultFrom(settled, reasonWithVerifiedEvidence);
      if (reasoning) {
        guard.update((current) => ({
          ...current,
          retrievedNumbers: [
            ...new Set([...current.retrievedNumbers, ...reasoningNumbers(reasoning.output)]),
          ],
        }));
      }
    },

    "turn.settled"(event, ctx) {
      if (event.data.outcome !== "completed") return;
      const current = guard.get();

      const answer =
        (event.data.reply ?? []).join("\n") ||
        reply(ctx.view, event.data.turnId)
          .map((part) => (typeof part.value === "string" ? part.value : ""))
          .filter((text) => text.length > 0)
          .join("\n");
      if (answer.trim().length === 0) return;

      // Validate even when no corpus search happened: a corpus-shaped citation
      // in an answer that never retrieved anything is invented by definition.
      // The numeric rule needs retrieved evidence to compare against, so it
      // stays scoped to turns that actually searched.
      const citation = validateCitations(answer, current.retrievedChunkIds);
      const allowed = new Set([
        ...current.retrievedNumbers,
        ...questionNumbers(ctx.view, event.data.turnId),
      ]);
      const unsupportedNumbers = current.sawCorpusSearch
        ? unsupportedNumericClaims(stripCitationReferences(answer), allowed)
        : [];
      if (citation.valid && unsupportedNumbers.length === 0) return;

      const findings: string[] = [];
      if (!citation.valid) {
        findings.push(
          current.sawCorpusSearch
            ? `passage ids that search_medical_corpus did not return: ${listed(
                citation.unknown,
                (chunkId) => `[${chunkId}]`,
              )}`
            : `passage ids cited without any search_medical_corpus result in this conversation: ${listed(
                citation.unknown,
                (chunkId) => `[${chunkId}]`,
              )}`,
        );
      }
      if (unsupportedNumbers.length > 0) {
        findings.push(
          `numbers that no retrieved passage states: ${listed(
            unsupportedNumbers,
            (value) => value,
          )}`,
        );
      }

      // A corrective turn that still fails is reported once and never
      // continued again, so the guard cannot loop.
      if (current.correctiveTurn) {
        console.warn("citation-guard: corrective turn is still ungrounded", {
          unknownCitations: citation.unknown.length,
          unsupportedNumbers: unsupportedNumbers.length,
        });
        return;
      }

      const continued = ctx.continue(
        current.sawCorpusSearch
          ? `Your answer contains ${findings.join("; and ")}. ` +
              "Rewrite the answer now. Cite only chunk ids the tool returned in this conversation, " +
              "reproduce each citationStamp exactly, and state only numbers that appear in the " +
              "retrieved passages, in that stamp, or in the user's question. Remove any claim those " +
              "passages do not support. If the corpus does not answer the question, say so instead " +
              "of inventing an id or a number."
          : `Your answer cites ${findings.join("; and ")}. ` +
              "No passage was retrieved in this conversation, so those ids cannot exist. " +
              "Call search_medical_corpus first and cite only the chunk ids it returns, or remove " +
              "the citations and answer without them. Never invent an id.",
      );
      if (continued.queued) {
        guard.update((current) => ({ ...current, continuationQueued: true }));
      } else {
        console.warn("citation-guard: corrective turn was not queued", {
          reason: continued.reason,
          unknownCitations: citation.unknown.length,
          unsupportedNumbers: unsupportedNumbers.length,
        });
      }
    },
  },
});
