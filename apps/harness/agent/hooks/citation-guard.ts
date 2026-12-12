import { defineState } from "eve/context";
import { call, deliveries, delivery, part, reply, type Cause, type SessionView } from "eve/events";
import { defineHook } from "eve/hooks";
import { toolResultFrom } from "eve/tools";

import { numericClaimSet, type ReasoningWireResponse } from "@repo/contracts";
import type { DoseResult } from "@repo/modules/clinical";

import calculateDose from "../tools/calculate_dose.ts";
import checkInteraction from "../tools/check_interaction.ts";
import counselingSheet from "../tools/counseling_sheet.ts";
import findEquivalentProducts from "../tools/find_equivalent_products.ts";
import lookupAlgerianRegistry from "../tools/lookup_algerian_registry.ts";
import patientPrecautions from "../tools/patient_precautions.ts";
import reasonWithVerifiedEvidence from "../tools/reason_with_verified_evidence.ts";
import reviewPrescription from "../tools/review_prescription.ts";
import searchMedicalCorpus from "../tools/search_medical_corpus.ts";
import {
  composeReplyText,
  decideGuardAction,
  evaluateGrounding,
  questionNumbersFrom,
  startsFromUser,
  type PassageNumbers,
} from "../lib/grounding-decision.ts";

/**
 * Enforce grounding on the conversational retrieval path.
 *
 * The model is asked to cite only chunk ids returned by
 * `search_medical_corpus`, to state only numbers those passages contain, and
 * to answer in the imposed four parts (a)-(d), but a prompt is not a boundary.
 * This hook records what the tools actually returned in the current turn, then
 * checks the finished reply against it: a cited id the tool never returned, a
 * clinical number the passages the answer cites do not state, a non-abstaining
 * answer that cites nothing after passages were retrieved, and a missing
 * imposed part are all contract failures.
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

interface CitationGuardState {
  /** True when this turn was started by this hook's corrective continuation. */
  readonly correctiveTurn: boolean;
  /** True once `search_medical_corpus` ran this turn, even with zero chunks. */
  readonly sawCorpusSearch: boolean;
  /** True once any evidence tool produced a result this turn. */
  readonly sawEvidenceTool: boolean;
  /** Chunk ids returned by `search_medical_corpus` in this turn. */
  readonly retrievedChunkIds: readonly string[];
  /**
   * Numbers each returned passage and its stamp state, keyed by chunk id.
   * The answer's numbers are checked against the passages it cites, not the
   * union of all of them.
   */
  readonly passageNumbers: readonly PassageNumbers[];
  /** Numbers deterministic evidence tools produced (dose arithmetic, graph answer). */
  readonly evidenceNumbers: readonly string[];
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
  passageNumbers: [],
  evidenceNumbers: [],
  questionNumbers: [],
  continuationQueued: false,
}));

/**
 * Merge the numbers of repeated searches of the same chunk.
 *
 * A model often searches twice for one passage with different query wording;
 * the passage's own numbers are the same, but the stamp can differ if the
 * source was refreshed. Keeping the union per chunk id is safe because the
 * chunk id is the citation key.
 */
function stampsOf(passage: PassageNumbers): string[] {
  return [
    ...(passage.citationStamps ?? []),
    ...(passage.citationStamp ? [passage.citationStamp] : []),
  ]
    .map((stamp) => stamp.trim())
    .filter((stamp) => stamp.length > 0);
}

function mergePassageNumbers(
  current: readonly PassageNumbers[],
  incoming: readonly PassageNumbers[],
): PassageNumbers[] {
  const merged = new Map<string, { numbers: Set<string>; stamps: Set<string> }>();
  const entryFor = (passage: PassageNumbers): { numbers: Set<string>; stamps: Set<string> } => {
    const entry = merged.get(passage.chunkId) ?? {
      numbers: new Set<string>(),
      stamps: new Set<string>(),
    };
    merged.set(passage.chunkId, entry);
    return entry;
  };
  for (const passage of current) {
    const entry = entryFor(passage);
    for (const number of passage.numbers) entry.numbers.add(number);
    for (const stamp of stampsOf(passage)) entry.stamps.add(stamp);
  }
  for (const passage of incoming) {
    const entry = entryFor(passage);
    for (const number of passage.numbers) entry.numbers.add(number);
    for (const stamp of stampsOf(passage)) entry.stamps.add(stamp);
  }
  return [...merged].map(([chunkId, entry]) => ({
    chunkId,
    numbers: [...entry.numbers],
    ...(entry.stamps.size > 0 ? { citationStamps: [...entry.stamps] } : {}),
  }));
}

/** A turn caused by this hook's continuation carries its name on the delivery. */
function startedByThisHook(view: SessionView, cause: Cause | undefined): boolean {
  if (!cause) return false;
  // A hook-cancelled or hook-started turn may name the hook directly.
  if ("hook" in cause) return cause.hook === HOOK_NAME;
  if (!("deliveryId" in cause)) return false;
  const source = delivery(view, cause.deliveryId)?.source;
  return source !== undefined && "hook" in source && source.hook === HOOK_NAME;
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function asList(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/**
 * The passages (and stamps) a precautions or counseling tool returned.
 *
 * Those tools retrieve corpus chunks internally and hand back excerpts or
 * sheet sentences keyed by chunkId. Registering them like search results
 * closes the perverse case where an answer cites a precautions chunkId that
 * no `search_medical_corpus` call in the turn returned: the citation would
 * read as invented and its numbers as ungrounded, although the tool that
 * produced the passage is the turn's own evidence.
 */
function passageFromRecord(
  record: Record<string, unknown>,
  texts: readonly (string | undefined)[],
): PassageNumbers | null {
  const chunkId = asText(record.chunkId);
  if (!chunkId) return null;
  const stamp = asText(record.citationStamp);
  return {
    chunkId,
    numbers: [...numericClaimSet(texts)],
    ...(stamp ? { citationStamps: [stamp] } : {}),
  };
}

/** Precautions excerpts: one passage per excerpt, keyed by its chunkId. */
function precautionPassages(output: unknown): PassageNumbers[] {
  const passages: PassageNumbers[] = [];
  for (const entry of asList(asRecord(output)?.excerpts)) {
    const record = asRecord(entry);
    if (!record) continue;
    const passage = passageFromRecord(record, [
      asText(record.excerpt),
      asText(record.citationStamp),
      asText(record.sourceName),
      asText(record.publicationDate),
    ]);
    if (passage) passages.push(passage);
  }
  return passages;
}

/**
 * SmPC interaction passages: one passage per classified passage, keyed by its
 * chunkId, mirroring the precautions handling above. `check_interaction`
 * retrieves corpus chunks internally and hands back their chunkId and
 * citationStamp beside the stance/rank, so citing one of those passages (as
 * its guidance requires) is grounded without a separate corpus search, and
 * the rank the passage carries grounds the level the answer states.
 */
function smpcPassages(output: unknown): PassageNumbers[] {
  const passages: PassageNumbers[] = [];
  for (const entry of asList(asRecord(output)?.smpcPassages)) {
    const record = asRecord(entry);
    if (!record) continue;
    const rank = typeof record.rank === "number" ? String(record.rank) : undefined;
    const passage = passageFromRecord(record, [
      asText(record.excerpt),
      asText(record.citationStamp),
      asText(record.sourceName),
      asText(record.stance),
      rank,
    ]);
    if (passage) passages.push(passage);
  }
  return passages;
}

/** Counseling sentences: one passage per sentence span, keyed by chunkId. */
function counselingPassages(output: unknown): PassageNumbers[] {
  const passages: PassageNumbers[] = [];
  const sheet = asRecord(asRecord(output)?.sheet);
  for (const sectionEntry of asList(sheet?.sections)) {
    const section = asRecord(sectionEntry);
    if (!section) continue;
    for (const sentenceEntry of asList(section.sentences)) {
      const sentence = asRecord(sentenceEntry);
      if (!sentence) continue;
      const passage = passageFromRecord(sentence, [
        asText(sentence.evidenceText),
        asText(sentence.text),
        asText(sentence.citationStamp),
        asText(sentence.sourceName),
        asText(sentence.publicationDate),
      ]);
      if (passage) passages.push(passage);
    }
  }
  return passages;
}

/** Collect the string/number values stored under `keys`, at any depth. */
function collectKeyedValues(
  value: unknown,
  keys: ReadonlySet<string>,
  into: string[],
  depth = 0,
): void {
  if (depth > 12) return;
  if (Array.isArray(value)) {
    for (const item of value) collectKeyedValues(item, keys, into, depth + 1);
    return;
  }
  const record = asRecord(value);
  if (!record) return;
  for (const [key, entry] of Object.entries(record)) {
    if (keys.has(key)) {
      if (typeof entry === "string" || typeof entry === "number") into.push(String(entry));
      else if (Array.isArray(entry)) {
        for (const item of entry) {
          if (typeof item === "string" || typeof item === "number") into.push(String(item));
        }
      }
    }
    collectKeyedValues(entry, keys, into, depth + 1);
  }
}

/**
 * The numbers a deterministic row tool produced, from the fields that carry
 * facts: registration numbers and dosages for register rows, severity ranks
 * and editions for interaction rows, alert passages and pair counts for a
 * prescription review. `guidance` prose is never harvested.
 */
function harvestedNumbers(output: unknown, keys: readonly string[]): string[] {
  const texts: string[] = [];
  collectKeyedValues(output, new Set(keys), texts);
  return [...numericClaimSet(texts)];
}

const REGISTER_KEYS = [
  "registrationNumber",
  "brand",
  "dci",
  "dciCode",
  "form",
  "dosage",
  "pack",
  "schedule",
  "holder",
  "holderCountry",
  "productType",
  "registrationStatus",
  "withdrawalDate",
  "withdrawalReason",
  "shelfLife",
  "query",
  "kind",
  "total",
  "strength",
  "formKey",
] as const;
const INTERACTION_KEYS = [
  "a",
  "b",
  "severity",
  "severityLabels",
  "severityRank",
  "thesaurusRank",
  "smpcRank",
  "smpcStance",
  "rank",
  "stance",
  "riskText",
  "sourcePages",
  "sourceId",
  "edition",
  "total",
  "absenceNotice",
  "chunkId",
  "citationStamp",
] as const;
const PRESCRIPTION_KEYS = [
  "severity",
  "severityLabels",
  "severityRank",
  "passage",
  "sourcePages",
  "sourceId",
  "edition",
  "pairKey",
  "aLabel",
  "bLabel",
  "thesaurusA",
  "thesaurusB",
  "total",
  "index",
  "pairIndex",
  "checkedPairs",
  "skippedPairs",
  "failedPairs",
  "pairsWithoutListedInteraction",
  "raw",
  "name",
  "strength",
  "registrationNumber",
  "registrationStatus",
  "dosage",
  "status",
] as const;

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
        passageNumbers: requestedByUser ? [] : (current.passageNumbers ?? []),
        evidenceNumbers: requestedByUser ? [] : (current.evidenceNumbers ?? []),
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
        // verbatim, so its dates must count as grounded evidence too. They are
        // kept per passage so only a passage the answer cites grounds them.
        const passages = result.output.chunks.map((chunk) => ({
          chunkId: chunk.chunkId,
          numbers: [
            ...numericClaimSet([
              chunk.content,
              chunk.citationStamp,
              chunk.title,
              chunk.sectionHeading,
              chunk.sourceName,
              chunk.publicationDate,
              chunk.collectedAt,
              chunk.extractedAt,
            ]),
          ],
          // The expected stamp travels with the passage so a cited chunk
          // whose stamp never appears verbatim in the answer is a failure.
          ...(chunk.citationStamp ? { citationStamps: [chunk.citationStamp] } : {}),
        }));
        guard.update((current) => ({
          ...current,
          // Record the search itself: an empty result means any corpus-shaped
          // citation in the answer is invented, not merely unverifiable.
          sawCorpusSearch: true,
          sawEvidenceTool: true,
          retrievedChunkIds: [...new Set([...current.retrievedChunkIds, ...chunkIds])],
          passageNumbers: mergePassageNumbers(current.passageNumbers ?? [], passages),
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
          evidenceNumbers: [
            ...new Set([...(current.evidenceNumbers ?? []), ...doseNumbers(dose.output)]),
          ],
        }));
      }
      const reasoning = toolResultFrom(settled, reasonWithVerifiedEvidence);
      if (reasoning) {
        guard.update((current) => ({
          ...current,
          sawEvidenceTool: true,
          evidenceNumbers: [
            ...new Set([...(current.evidenceNumbers ?? []), ...reasoningNumbers(reasoning.output)]),
          ],
        }));
      }
      // Register and interaction lookups are deterministic evidence as well:
      // their rows are facts, and an answer built on them still owes the
      // imposed format. The numbers those rows state (registration numbers,
      // dosages, editions, severity ranks, source pages) join the allowed
      // set, so quoting a row is grounded and inventing one is not.
      const registry = toolResultFrom(settled, lookupAlgerianRegistry);
      if (registry) {
        guard.update((current) => ({
          ...current,
          sawEvidenceTool: true,
          evidenceNumbers: [
            ...new Set([
              ...(current.evidenceNumbers ?? []),
              ...harvestedNumbers(registry.output, REGISTER_KEYS),
            ]),
          ],
        }));
      }
      const interaction = toolResultFrom(settled, checkInteraction);
      if (interaction) {
        // The SmPC passages join the candidate set like precautions excerpts
        // do, so their chunkIds and stamps are grounded citations and the
        // rank/stance they carry is checked per passage, not only globally.
        const passages = smpcPassages(interaction.output);
        guard.update((current) => ({
          ...current,
          sawEvidenceTool: true,
          retrievedChunkIds: [
            ...new Set([...current.retrievedChunkIds, ...passages.map((p) => p.chunkId)]),
          ],
          passageNumbers: mergePassageNumbers(current.passageNumbers ?? [], passages),
          evidenceNumbers: [
            ...new Set([
              ...(current.evidenceNumbers ?? []),
              ...harvestedNumbers(interaction.output, INTERACTION_KEYS),
            ]),
          ],
        }));
      }

      // Every remaining evidence tool registers too. Precautions excerpts and
      // counseling sentences carry chunkIds: they join the candidate set and
      // the per-passage numbers (with their stamps), so citing them without
      // a separate corpus search is grounded. Equivalent products and a
      // prescription review are register/interaction rows: their fact fields
      // (registration numbers, dosages, alert levels and passages, editions)
      // join the deterministic numbers.
      const precautions = toolResultFrom(settled, patientPrecautions);
      if (precautions) {
        const passages = precautionPassages(precautions.output);
        guard.update((current) => ({
          ...current,
          sawEvidenceTool: true,
          retrievedChunkIds: [
            ...new Set([...current.retrievedChunkIds, ...passages.map((p) => p.chunkId)]),
          ],
          passageNumbers: mergePassageNumbers(current.passageNumbers ?? [], passages),
        }));
      }
      const counseling = toolResultFrom(settled, counselingSheet);
      if (counseling) {
        const passages = counselingPassages(counseling.output);
        guard.update((current) => ({
          ...current,
          sawEvidenceTool: true,
          retrievedChunkIds: [
            ...new Set([...current.retrievedChunkIds, ...passages.map((p) => p.chunkId)]),
          ],
          passageNumbers: mergePassageNumbers(current.passageNumbers ?? [], passages),
        }));
      }
      const equivalents = toolResultFrom(settled, findEquivalentProducts);
      if (equivalents) {
        guard.update((current) => ({
          ...current,
          sawEvidenceTool: true,
          evidenceNumbers: [
            ...new Set([
              ...(current.evidenceNumbers ?? []),
              ...harvestedNumbers(equivalents.output, REGISTER_KEYS),
            ]),
          ],
        }));
      }
      const prescription = toolResultFrom(settled, reviewPrescription);
      if (prescription) {
        guard.update((current) => ({
          ...current,
          sawEvidenceTool: true,
          evidenceNumbers: [
            ...new Set([
              ...(current.evidenceNumbers ?? []),
              ...harvestedNumbers(prescription.output, PRESCRIPTION_KEYS),
            ]),
          ],
        }));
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
      const asked = questionNumbersFrom(deliveries(ctx.view, { turnId: event.data.turnId }));
      const questionNumberSet = [...new Set([...current.questionNumbers, ...asked])];
      if (asked.length > 0) {
        guard.update((state) => ({ ...state, questionNumbers: questionNumberSet }));
      }

      // Validate every finished answer, searched or not: a corpus-shaped
      // citation in an answer that never retrieved anything is invented by
      // definition, and a significant number is grounded only by a cited
      // passage, a deterministic tool result, a validated reasoning answer,
      // or the user's own question.
      const decision = evaluateGrounding({
        answer,
        retrievedChunkIds: current.retrievedChunkIds,
        passageNumbers: current.passageNumbers ?? [],
        evidenceNumbers: current.evidenceNumbers ?? [],
        questionNumbers: questionNumberSet,
        sawCorpusSearch: current.sawCorpusSearch,
        sawEvidenceTool: current.sawEvidenceTool,
        correctiveTurn: current.correctiveTurn,
      });
      const action = decideGuardAction({
        decision,
        correctiveTurn: current.correctiveTurn,
        sawCorpusSearch: current.sawCorpusSearch,
      });
      // A corrective turn that still fails is reported once and never
      // continued again, so the guard cannot loop. When the failure is a
      // citation or a number, the answer is blocked: the hook cannot retract a
      // settled reply, but it never marks it verified, and the evidence panel
      // renders the same finding as a destructive block for the reader.
      if (action.kind === "none") return;
      if (action.kind === "block") {
        console.error("citation-guard: answer blocked after the corrective continuation", {
          ...action.counts,
        });
        return;
      }
      if (action.kind === "report") {
        console.warn("citation-guard: corrective turn is still ungrounded", {
          ...action.counts,
        });
        return;
      }

      const continued = ctx.continue(action.message);
      if (continued.queued) {
        guard.update((current) => ({ ...current, continuationQueued: true }));
      } else {
        console.warn("citation-guard: corrective turn was not queued", {
          reason: continued.reason,
          unknownCitations: decision.citation.unknown.length,
          unsupportedNumbers: decision.unsupportedNumbers.length,
        });
      }
    },
  },
});
