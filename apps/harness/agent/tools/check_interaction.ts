import { defineTool } from "eve/tools";
import { z } from "zod";

import { lookupInteractions } from "../lib/interaction-client.ts";

/**
 * Deterministic lookup over the ANSM Thesaurus of drug interactions.
 *
 * This is the tool for the brief's interaction question ("can X and Y be taken
 * together, at which level"). It returns rows, not prose: the ANSM constraint
 * level, the risk text and the source edition. It is a foreign institutional
 * reference, so it always supplements - never replaces - the Algerian SmPC.
 */
export default defineTool({
  description:
    "Look up a medicine pair in the ANSM Thesaurus of drug interactions (September 2023 edition). " +
    "Returns the constraint level - Contre-indication (rank 1), Association déconseillée (2), " +
    "Précaution d'emploi (3), A prendre en compte (4) - with the risk text, source and edition. " +
    "Use it whenever the user asks whether two medicines can be taken together or what the " +
    "interaction level is. It is a FOREIGN institutional reference: it supplements the Algerian " +
    "SmPC and never replaces it. Also call search_medical_corpus for the Algerian product " +
    "information when the question is clinical. " +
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

    const result = await lookupInteractions(principal, input);

    return {
      a: result.a,
      b: result.b,
      interactions: result.interactions,
      total: result.total,
      truncated: result.truncated,
      noListedInteraction: result.noListedInteraction,
      disclaimer: result.disclaimer,
      absenceNotice: result.absenceNotice,
      guidance:
        "Report the ANSM level by name and rank exactly as returned, quote the risk text, and " +
        "name the source (ANSM Thesaurus) and edition. " +
        "If `noListedInteraction` is true, say the Thesaurus lists no interaction for this pair " +
        "and repeat the absence notice; never turn it into 'no risk' or 'safe'. " +
        "If `truncated` is true, `total` is how many rows match: state that number. " +
        "Always add that the Thesaurus is a foreign reference and the Algerian SmPC remains the " +
        "reference for the registered product.",
    };
  },
});
