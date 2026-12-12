import { defineTool } from "eve/tools";
import { z } from "zod";

import {
  SMPC_CLASSIFIER_LIMITS_NOTICE,
  SMPC_NOT_CHECKED_NOTICE,
  assessSmpcInteractionPassages,
  type SmpcInteractionAssessment,
} from "@repo/services/retrieval/interactions";
import { lookupInteractions } from "../lib/interaction-client.ts";
import { searchMedicalCorpus, type RetrievalClientChunk } from "../lib/retrieval-client.ts";

/**
 * Deterministic ANSM Thesaurus lookup, set beside the SmPC interaction
 * sections.
 *
 * This is the tool for the brief's interaction question ("can X and Y be taken
 * together, at which level"). It returns rows, not prose: the ANSM constraint
 * level, the risk text and the source edition. It is a foreign institutional
 * reference, so it always supplements - never replaces - the Algerian SmPC.
 *
 * When a pair is given, the tool also searches the corpus for interaction-
 * section (§4.5) passages naming the pair and classifies their stance with a
 * deterministic keyword classifier. The Thesaurus rank and the SmPC stance
 * are both reported, unmerged and never downgraded: when they differ,
 * `smpcDisagreesWithThesaurus` is true and the model presents both. When the
 * corpus search is unavailable the Thesaurus rows are returned alone with
 * `smpcChecked: false` - an unsearched corpus is never reported as agreement.
 */

/** Strongest Thesaurus rank among the returned rows; null when none is listed. */
function strongestThesaurusRank(
  interactions: readonly { readonly severityRank: number }[],
): number | null {
  const ranks = interactions
    .map((interaction) => interaction.severityRank)
    .filter((rank) => Number.isInteger(rank) && rank >= 1 && rank <= 4);
  return ranks.length > 0 ? Math.min(...ranks) : null;
}

function smpcGuidance(assessment: SmpcInteractionAssessment): string {
  if (!assessment.smpcChecked) {
    return (
      `${SMPC_NOT_CHECKED_NOTICE} Say the SmPC passages were not checked; do not claim ` +
      "agreement or disagreement with the Thesaurus."
    );
  }
  const disagreement =
    assessment.smpcDisagreesWithThesaurus === null
      ? "no agreement or disagreement is claimed"
      : assessment.smpcDisagreesWithThesaurus
        ? "the retrieved SmPC passages and the Thesaurus DISAGREE: present both levels " +
          "with their sources and do not merge them into one level or pick one silently"
        : "the retrieved SmPC passages and the Thesaurus agree at the stated rank";
  return (
    `SmPC interaction-section passages were retrieved and keyword-classified ` +
    `(smpcStance ${assessment.smpcStance ?? "none"}, smpcRank ${assessment.smpcRank ?? "none"}; ` +
    `smpcDisagreesWithThesaurus=${String(assessment.smpcDisagreesWithThesaurus)}): ${disagreement}. ` +
    "Never downgrade or replace the Thesaurus rank because of the SmPC stance; show both. " +
    "For every SmPC passage you rely on, cite its chunkId and reproduce its citationStamp " +
    `exactly. ${SMPC_CLASSIFIER_LIMITS_NOTICE}`
  );
}

export default defineTool({
  description:
    "Look up a medicine pair in the ANSM Thesaurus of drug interactions (September 2023 edition). " +
    "Returns the constraint level - Contre-indication (rank 1), Association déconseillée (2), " +
    "Précaution d'emploi (3), A prendre en compte (4) - with the risk text, source and edition. " +
    "Use it whenever the user asks whether two medicines can be taken together or what the " +
    "interaction level is. It is a FOREIGN institutional reference: it supplements the Algerian " +
    "SmPC and never replaces it. For a pair, the tool also searches the corpus for SmPC " +
    "interaction-section passages naming the pair and reports a deterministic keyword stance " +
    "(smpcStance/smpcRank) beside the Thesaurus rows, with smpcChecked and " +
    "smpcDisagreesWithThesaurus stating whether the two sources agree. The Thesaurus rank is " +
    "never downgraded by the SmPC stance: when the sources disagree, present both levels. " +
    "When smpcChecked is false the SmPC passages were not checked and no agreement is claimed. " +
    "You may still call search_medical_corpus for broader Algerian product information. " +
    "The Thesaurus is frozen at the September 2023 edition, so state the edition. " +
    "An absent interaction is NOT evidence of safety: if nothing is listed, say the Thesaurus " +
    "lists no interaction and repeat the absence notice - never say the combination is safe. " +
    "A listed interaction never clears the pair either: absence is still not safety. " +
    "Names are matched exactly (accents and case folded) against Thesaurus substances and " +
    "classes; for an Algerian brand, first call lookup_algerian_registry and pass its `dci`.",
  inputSchema: z.object({
    a: z
      .string()
      .min(2)
      .max(128)
      .describe(
        "First medicine: an INN/substance (paracétamol, warfarine) or a Thesaurus class name " +
          "(antivitamines K). For a brand, resolve it with lookup_algerian_registry first.",
      ),
    b: z
      .string()
      .min(2)
      .max(128)
      .optional()
      .describe(
        "Second medicine. Omit to list every Thesaurus interaction recorded for `a` " +
          "(useful for 'what interacts with X?').",
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(25)
      .optional()
      .describe("Maximum rows to return. Defaults to 10."),
  }),
  async execute(input, ctx) {
    const principal =
      ctx.session.auth.current?.principalId ?? ctx.session.auth.initiator?.principalId;
    if (!principal) {
      throw new Error(
        "Interaction lookup requires an authenticated caller; this session has no principal.",
      );
    }

    // The Thesaurus lookup runs first and its failure propagates, exactly as
    // before: without rows there is nothing to set beside the SmPC stance.
    const result = await lookupInteractions(principal, input);
    const thesaurusRank = result.b === null ? null : strongestThesaurusRank(result.interactions);

    let assessment: SmpcInteractionAssessment;
    let smpcChunks: readonly RetrievalClientChunk[] = [];
    if (result.b === null) {
      assessment = assessSmpcInteractionPassages({
        passages: [],
        a: result.a,
        b: null,
        thesaurusRank,
        checked: false,
      });
    } else {
      try {
        const corpus = await searchMedicalCorpus(principal, {
          query: `${input.a} ${input.b} interactions`,
          limit: 6,
          sectionCodes: ["interactions"],
        });
        smpcChunks = corpus.chunks;
        const interactionChunks = corpus.chunks.filter((chunk) =>
          chunk.sectionCodes.includes("interactions"),
        );
        const passages = (interactionChunks.length > 0 ? interactionChunks : corpus.chunks).map(
          (chunk) => ({
            chunkId: chunk.chunkId,
            sourceId: chunk.sourceId,
            sourceName: chunk.sourceName,
            content: chunk.content,
          }),
        );
        assessment = assessSmpcInteractionPassages({
          passages,
          a: result.a,
          b: result.b,
          thesaurusRank,
          checked: true,
        });
      } catch {
        // A failed corpus search degrades to the Thesaurus rows alone. The
        // unchecked assessment claims no agreement and no disagreement.
        smpcChunks = [];
        assessment = assessSmpcInteractionPassages({
          passages: [],
          a: result.a,
          b: result.b,
          thesaurusRank,
          checked: false,
        });
      }
    }

    const citationByChunk = new Map(
      smpcChunks.map((chunk) => [
        chunk.chunkId,
        { citation: chunk.citation, citationStamp: chunk.citationStamp },
      ]),
    );

    return {
      a: result.a,
      b: result.b,
      interactions: result.interactions,
      total: result.total,
      truncated: result.truncated,
      noListedInteraction: result.noListedInteraction,
      disclaimer: result.disclaimer,
      absenceNotice: result.absenceNotice,
      thesaurusRank,
      smpcChecked: assessment.smpcChecked,
      smpcStance: assessment.smpcStance,
      smpcRank: assessment.smpcRank,
      smpcDisagreesWithThesaurus: assessment.smpcDisagreesWithThesaurus,
      smpcPassages: assessment.passages.map((passage) => ({
        ...passage,
        citation: passage.chunkId ? (citationByChunk.get(passage.chunkId)?.citation ?? null) : null,
        citationStamp: passage.chunkId
          ? (citationByChunk.get(passage.chunkId)?.citationStamp ?? null)
          : null,
      })),
      guidance:
        "Report the ANSM level by name and rank exactly as returned, quote the risk text, and " +
        "name the source (ANSM Thesaurus) and edition. Never downgrade the Thesaurus rank " +
        "because an SmPC stance differs; show both levels with their sources. " +
        smpcGuidance(assessment) +
        " If `noListedInteraction` is true, say the Thesaurus lists no interaction for this pair " +
        "and repeat the absence notice; never turn it into 'no risk' or 'safe'. " +
        "If `truncated` is true, `total` is how many rows match: state that number. " +
        "Always add that the Thesaurus is a foreign reference and the Algerian SmPC remains the " +
        "reference for the registered product.",
    };
  },
});
