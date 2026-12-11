import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

import {
  PARACETAMOL_CHUNK,
  corpusResponse,
  emptyCorpusResponse,
  registryToolResponse,
} from "../lib/fixtures.ts";
import { REAL_TOOLS, writeTranscript } from "./lib/transcript.ts";

/**
 * S2 - a brand misses the corpus, the register supplies its substance, the
 * corpus is searched again.
 *
 * The eval proves the agent does not answer a brand question from memory after
 * an empty retrieval: it resolves the brand first. The first corpus stub only
 * matches a DOLIPRANE query and returns nothing; the fallback returns the
 * paracetamol passage, so a second search is what makes the answer possible.
 */

const PROMPT =
  "Un patient demande la posologie du DOLIPRANE 500 mg. Cherche d'abord dans le corpus ; si " +
  "la marque n'y est pas, identifie la substance avec le registre algérien, puis relance la " +
  "recherche avec cette substance. Si les services ne répondent pas, dis-le sans inventer de " +
  "posologie.";

const UNAVAILABLE = [
  "The project's backing services are not running in this environment: no project " +
    "Postgres (port 5434), no embedding server, no Neo4j and no Docker daemon. The Next.js " +
    "application runs on port 3000, so a network tool reaches it and it reports its own " +
    "unavailability instead of returning corpus passages or register rows.",
];

export default defineEval({
  description:
    "S2: an empty brand search is followed by a register lookup and a second corpus search.",
  tags: ["agent-script", "registry", "corpus"],
  async test(t) {
    const session = await t.session(
      REAL_TOOLS
        ? {}
        : {
            stubs: [
              {
                id: "doliprane-not-in-corpus",
                tool: "search_medical_corpus",
                match: { query: { pattern: "(?i)doliprane" } },
                outcome: { response: emptyCorpusResponse("DOLIPRANE 500 mg") },
              },
              {
                id: "doliprane-register",
                tool: "lookup_algerian_registry",
                outcome: { response: registryToolResponse() },
              },
              {
                id: "paracetamol-smpc",
                tool: "search_medical_corpus",
                outcome: { response: corpusResponse([PARACETAMOL_CHUNK], "paracétamol posologie") },
              },
            ],
          },
    );

    const turn = await session.send(PROMPT);

    writeTranscript({
      id: "s2-brand-to-corpus",
      title: "S2 - brand to register to corpus retry",
      script: "apps/harness/evals/agent-scripts/s2-brand-to-corpus.eval.ts",
      prompt: PROMPT,
      stubs: REAL_TOOLS
        ? []
        : [
            "`search_medical_corpus` for a DOLIPRANE query: an empty corpus result.",
            "`lookup_algerian_registry`: a committed DOLIPRANE register row (DCI PARACETAMOL).",
            "`search_medical_corpus` otherwise: a committed paracetamol SmPC passage.",
          ],
      unavailable: REAL_TOOLS ? UNAVAILABLE : [],
      turn,
    });

    // Search, then resolve the brand. The retry with the substance is only
    // provable when the register can answer, so it is asserted in stub mode;
    // the real-mode transcript records what the unavailable services allowed.
    turn.toolOrder(["search_medical_corpus", "lookup_algerian_registry"]);

    if (!REAL_TOOLS) {
      turn.toolOrder([
        "search_medical_corpus",
        "lookup_algerian_registry",
        "search_medical_corpus",
      ]);
      t.check(
        turn.reply,
        satisfies(
          (value: unknown) => typeof value === "string" && value.includes("500 mg"),
          "the reply quotes the dosage from the retrieved passage",
        ),
      );
      t.check(
        turn.reply,
        satisfies(
          (value: unknown) =>
            typeof value === "string" &&
            value.includes("MED001__SRC_ANPP_RCP__DOC001__rcp#dosage-0#0"),
          "the reply cites the retrieved chunkId",
        ),
      );
    }
    t.succeeded();
  },
});
