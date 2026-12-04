import { defineTool } from "eve/tools";
import { z } from "zod";

import { reasonWithVerifiedGraphEvidence } from "../lib/reasoning-client.ts";

/**
 * Validated graph reasoning tool.
 *
 * The application loads published graph evidence server-side, validates the
 * lifecycle and snapshot identity of every item, asks Groq for one complete
 * structured answer, and validates every citation, URL, relationship, verdict,
 * and numeric claim before returning it. The harness never receives raw model
 * prose from this path.
 */
export default defineTool({
  description:
    "Explain or conclude from the published Algerian medicine knowledge graph using verified evidence. " +
    "Use this for questions about registration status, product composition, therapeutic class, " +
    "authorization holder, dose form, provenance, relationships between register entities, or when " +
    "the user asks you to justify or compare graph facts. " +
    "The tool returns a fully validated result with answer, explanation, citations, source URLs, " +
    "limitations, conflict status, and diagnostics. Reproduce `answer` and `explanation` without " +
    "adding claims, numbers, graph relationships, evidence ids, or URLs. Cite only the entries in " +
    "`citations`. If `source` is `fallback`, tell the user the model explanation was unavailable and " +
    "present the deterministic evidence summary. If `conflict` is non-null, state that the sources " +
    "disagree and do not choose a winner.",
  inputSchema: z.object({
    question: z
      .string()
      .min(2)
      .max(512)
      .describe(
        "The graph question to answer, in English, French, or Arabic. Include the product name, " +
          "registration number, or entity the question is about.",
      ),
  }),
  async execute(input, ctx) {
    const principal =
      ctx.session.auth.current?.principalId ?? ctx.session.auth.initiator?.principalId;
    if (!principal) {
      throw new Error(
        "Graph reasoning requires an authenticated caller; this session has no principal.",
      );
    }
    return await reasonWithVerifiedGraphEvidence(principal, { question: input.question });
  },
});
