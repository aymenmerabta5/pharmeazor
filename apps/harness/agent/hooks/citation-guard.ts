import { defineState } from "eve/context";
import { call, delivery, reply, type Cause, type SessionView } from "eve/events";
import { defineHook } from "eve/hooks";
import { toolResultFrom } from "eve/tools";

import { validateCitations } from "@repo/modules/retrieval";
import searchMedicalCorpus from "../tools/search_medical_corpus.ts";

/**
 * Enforce citation membership on the conversational retrieval path.
 *
 * The model is asked to cite only chunk ids returned by
 * `search_medical_corpus`, but a prompt is not a boundary. This hook records
 * the ids the tool actually returned in the current turn, then checks the
 * finished reply. An invented id gets exactly one corrective continuation:
 * the corrective turn is recognized by the delivery's `hook` source, so a
 * second failure is reported and left alone instead of looping.
 *
 * This is not a "show your steps" hook. Tool calls and activity already reach
 * the UI through the Eve stream; the only thing added here is the hard rule
 * from `docs/RETRIEVAL.md`: a cited chunk that was never retrieved fails.
 */

const HOOK_NAME = "citation-guard";
const MAX_REPORTED_UNKNOWN = 8;

interface CitationGuardState {
  /** True when this turn was started by this hook's corrective continuation. */
  readonly correctiveTurn: boolean;
  /** True once `search_medical_corpus` ran this turn, even with zero chunks. */
  readonly sawCorpusSearch: boolean;
  /** Chunk ids returned by `search_medical_corpus` in this turn. */
  readonly retrievedChunkIds: readonly string[];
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
        // The flag covers exactly the next turn; a later turn clears it.
        continuationQueued: false,
      }));
    },

    "call.settled"(event, ctx) {
      const result = toolResultFrom(call(ctx.view, event.data.callId), searchMedicalCorpus);
      if (!result) return;
      const chunkIds = result.output.chunks.map((chunk) => chunk.chunkId);
      guard.update((current) => ({
        ...current,
        // Record the search itself: an empty result means any corpus-shaped
        // citation in the answer is invented, not merely unverifiable.
        sawCorpusSearch: true,
        retrievedChunkIds: [...new Set([...current.retrievedChunkIds, ...chunkIds])],
      }));
    },

    "turn.settled"(event, ctx) {
      if (event.data.outcome !== "completed") return;
      const current = guard.get();
      // Without a corpus search there is no candidate set to validate against.
      if (!current.sawCorpusSearch) return;

      const answer =
        (event.data.reply ?? []).join("\n") ||
        reply(ctx.view, event.data.turnId)
          .map((part) => (typeof part.value === "string" ? part.value : ""))
          .filter((text) => text.length > 0)
          .join("\n");
      if (answer.trim().length === 0) return;

      const validation = validateCitations(answer, current.retrievedChunkIds);
      if (validation.valid) return;

      const unknown = validation.unknown
        .slice(0, MAX_REPORTED_UNKNOWN)
        .map((chunkId) => `[${chunkId}]`)
        .join(", ");
      const omitted = validation.unknown.length - MAX_REPORTED_UNKNOWN;
      const listed = omitted > 0 ? `${unknown} (+${omitted} more)` : unknown;

      // A corrective turn that still fails is reported once and never
      // continued again, so the guard cannot loop.
      if (current.correctiveTurn) {
        console.warn("citation-guard: corrective turn still cited unknown passage ids", {
          unknown: validation.unknown.length,
          listed,
        });
        return;
      }

      const continued = ctx.continue(
        `Your answer cited passage ids that search_medical_corpus did not return: ${listed}. ` +
          "Rewrite the answer now. Cite only chunk ids the tool returned in this conversation, " +
          "reproduce each citationStamp exactly, and remove any claim those passages do not " +
          "support. If the corpus does not answer the question, say so instead of inventing an id.",
      );
      if (continued.queued) {
        guard.update((current) => ({ ...current, continuationQueued: true }));
      } else {
        console.warn("citation-guard: corrective turn was not queued", {
          reason: continued.reason,
          unknown: validation.unknown.length,
        });
      }
    },
  },
});
