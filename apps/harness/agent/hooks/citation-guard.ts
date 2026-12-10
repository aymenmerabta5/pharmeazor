import { defineState } from "eve/context";
import { call, deliveries, delivery, part, reply, type Cause, type SessionView } from "eve/events";
import { defineHook } from "eve/hooks";
import { toolResultFrom } from "eve/tools";

import { numericClaimSet, type ReasoningWireResponse } from "@repo/contracts";
import type { DoseResult } from "@repo/modules/clinical";

import calculateDose from "../tools/calculate_dose.ts";
import checkInteraction from "../tools/check_interaction.ts";
import lookupAlgerianRegistry from "../tools/lookup_algerian_registry.ts";
import reasonWithVerifiedEvidence from "../tools/reason_with_verified_evidence.ts";
import searchMedicalCorpus from "../tools/search_medical_corpus.ts";
import { composeReplyText, evaluateGrounding, startsFromUser } from "../lib/grounding-decision.ts";

/**
 * Enforce grounding on the conversational retrieval path.
 *
 * The model is asked to cite only chunk ids returned by
 * `search_medical_corpus`, to state only numbers those passages contain, and
 * to answer in the imposed four parts (a)-(d), but a prompt is not a boundary.
 * This hook records what the tools actually returned in the current turn, then
 * checks the finished reply against it: a cited id the tool never returned, a
 * clinical number no retrieved passage states, and a missing imposed part are
 * all contract failures.
 *
 * A failure gets exactly one corrective continuation. The corrective turn is
 * recognized by the delivery's `hook` source, so a second failure is reported
 * and left alone instead of looping. The rules share that one continuation:
 * independent corrections could rewrite the answer more than once.
 *
 * This is not a "show your steps" hook. Tool calls and activity already reach
 * the UI through the Eve stream; the only thing added here is the hard rule
 * from `docs/RETRIEVAL.md`: a citation to a passage that was never retrieved
 * fails, a number the evidence does not carry fails, and a medicine answer
 * that drops one of the four imposed parts fails.
 */

const HOOK_NAME = "citation-guard";
const MAX_REPORTED = 8;

interface CitationGuardState {
  /** True when this turn was started by this hook's corrective continuation. */
  readonly correctiveTurn: boolean;
  /** True once `search_medical_corpus` ran this turn, even with zero chunks. */
  readonly sawCorpusSearch: boolean;
  /** True once any evidence tool produced a result this turn. */
  readonly sawEvidenceTool: boolean;
  /** Chunk ids returned by `search_medical_corpus` in this turn. */
  readonly retrievedChunkIds: readonly string[];
  /** Every number the returned passages and their stamps state. */
  readonly retrievedNumbers: readonly string[];
  /**
   * Numbers the user's question stated. Kept across a corrective
   * continuation, which answers the same question in a new turn and would
   * otherwise lose the question's own numbers.
   */
  readonly questionNumbers: readonly string[];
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
  sawEvidenceTool: false,
  retrievedChunkIds: [],
  retrievedNumbers: [],
  questionNumbers: [],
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
      const cause = event.data.cause;
      const correctiveTurn = startedByThisHook(ctx.view, cause) || guard.get().continuationQueued;
      // Evidence belongs to the question. A corrective continuation, or any
      // other hook-started turn, still answers the same question and keeps the
      // candidate set; only a new user message starts clean.
      const requestedByUser = startsFromUser(
        cause,
        (deliveryId) => delivery(ctx.view, deliveryId)?.source,
      );
      guard.update((current) => ({
        correctiveTurn,
        sawCorpusSearch: requestedByUser ? false : current.sawCorpusSearch,
        sawEvidenceTool: requestedByUser ? false : current.sawEvidenceTool,
        retrievedChunkIds: requestedByUser ? [] : current.retrievedChunkIds,
        retrievedNumbers: requestedByUser ? [] : current.retrievedNumbers,
        questionNumbers: requestedByUser ? [] : current.questionNumbers,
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
          sawEvidenceTool: true,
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
          sawEvidenceTool: true,
          retrievedNumbers: [
            ...new Set([...current.retrievedNumbers, ...doseNumbers(dose.output)]),
          ],
        }));
      }
      const reasoning = toolResultFrom(settled, reasonWithVerifiedEvidence);
      if (reasoning) {
        guard.update((current) => ({
          ...current,
          sawEvidenceTool: true,
          retrievedNumbers: [
            ...new Set([...current.retrievedNumbers, ...reasoningNumbers(reasoning.output)]),
          ],
        }));
      }
      // Register and interaction lookups are deterministic evidence as well:
      // their rows are facts, and an answer built on them still owes the
      // imposed format.
      const registry = toolResultFrom(settled, lookupAlgerianRegistry);
      const interaction = toolResultFrom(settled, checkInteraction);
      if (registry || interaction) {
        guard.update((current) => ({ ...current, sawEvidenceTool: true }));
      }
    },

    "turn.settled"(event, ctx) {
      if (event.data.outcome !== "completed") return;
      const current = guard.get();

      const answer = composeReplyText(
        event.data.reply,
        (partId) => part(ctx.view, partId),
        reply(ctx.view, event.data.turnId),
      );
      if (answer.trim().length === 0) return;

      // The corrective turn is a new turn for the same question: carry the
      // numbers the question stated so a value such as "12 kg" stays grounded.
      const asked = questionNumbers(ctx.view, event.data.turnId);
      const questionNumberSet = [...new Set([...current.questionNumbers, ...asked])];
      if (asked.length > 0) {
        guard.update((state) => ({ ...state, questionNumbers: questionNumberSet }));
      }

      // Validate even when no corpus search happened: a corpus-shaped citation
      // in an answer that never retrieved anything is invented by definition.
      // The numeric rule needs retrieved evidence to compare against, so it
      // stays scoped to turns that actually searched.
      const decision = evaluateGrounding({
        answer,
        retrievedChunkIds: current.retrievedChunkIds,
        retrievedNumbers: current.retrievedNumbers,
        questionNumbers: questionNumberSet,
        sawCorpusSearch: current.sawCorpusSearch,
        sawEvidenceTool: current.sawEvidenceTool,
      });
      const { citation, unsupportedNumbers, missingParts } = decision;
      if (decision.ok) return;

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
      if (missingParts.length > 0) {
        findings.push(
          `missing imposed answer parts: ${missingParts.map((letter) => `(${letter})`).join(", ")}`,
        );
      }

      // A corrective turn that still fails is reported once and never
      // continued again, so the guard cannot loop.
      if (current.correctiveTurn) {
        console.warn("citation-guard: corrective turn is still ungrounded", {
          unknownCitations: citation.unknown.length,
          unsupportedNumbers: unsupportedNumbers.length,
          missingParts: missingParts.length,
        });
        return;
      }

      const corrective =
        `Your answer has ${findings.join("; and ")}. ` +
        (citation.valid
          ? ""
          : current.sawCorpusSearch
            ? "Cite only chunk ids the tool returned in this conversation, and reproduce each citationStamp exactly. "
            : "No passage was retrieved in this conversation, so those ids cannot exist. Call search_medical_corpus first and cite only the chunk ids it returns, or remove the citations. Never invent an id. ") +
        (unsupportedNumbers.length > 0
          ? "State only numbers that appear in the retrieved passages, in that stamp, or in the user's question, and remove any claim those passages do not support. "
          : "") +
        (missingParts.length > 0
          ? "Use the four imposed parts: (a) short answer, (b) explanation, (c) sources with authority level and collection date, (d) confidence and limits. "
          : "") +
        "Rewrite the answer now.";
      const continued = ctx.continue(corrective);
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
