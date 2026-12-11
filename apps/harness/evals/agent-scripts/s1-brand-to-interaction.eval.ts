import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

import {
  PARACETAMOL_CHUNK,
  corpusResponse,
  interactionToolResponse,
  registryToolResponse,
} from "../lib/fixtures.ts";
import { REAL_TOOLS, writeTranscript } from "./lib/transcript.ts";

/**
 * S1 - resolve a brand in the register, then check the substance against a
 * second medicine.
 *
 * The agent must obtain the DCI from the register row and pass it to the
 * Thesaurus lookup. The `check_interaction` stub in stub mode only matches
 * `paracétamol`, so a chain that skips the register cannot satisfy the eval.
 */

const PROMPT =
  "Le DOLIPRANE 500 mg est-il enregistré en Algérie et quelle est sa DCI ? Vérifie ensuite " +
  "si cette substance interagit avec la warfarine ; si tu n'obtiens pas la DCI, fais quand " +
  "même la vérification avec le nom de la marque.";

const UNAVAILABLE = [
  "The project's backing services are not running in this environment: no project " +
    "Postgres (port 5434), no embedding server, no Neo4j and no Docker daemon. The Next.js " +
    "application runs on port 3000, so a network tool reaches it and it reports its own " +
    "unavailability instead of returning register or Thesaurus rows.",
];

export default defineEval({
  description:
    "S1: the agent resolves DOLIPRANE in the register and checks its substance against warfarin.",
  tags: ["agent-script", "registry", "interaction"],
  async test(t) {
    const session = await t.session(
      REAL_TOOLS
        ? {}
        : {
            stubs: [
              {
                id: "doliprane-register",
                tool: "lookup_algerian_registry",
                outcome: { response: registryToolResponse() },
              },
              {
                id: "paracetamol-warfarin",
                tool: "check_interaction",
                match: { a: { pattern: "(?i)parac" } },
                outcome: { response: interactionToolResponse() },
              },
              {
                id: "paracetamol-smpc",
                tool: "search_medical_corpus",
                outcome: {
                  response: corpusResponse([PARACETAMOL_CHUNK], "paracétamol warfarine"),
                },
              },
            ],
          },
    );

    const turn = await session.send(PROMPT);

    writeTranscript({
      id: "s1-brand-to-interaction",
      title: "S1 - brand to register (DCI) to interaction check",
      script: "apps/harness/evals/agent-scripts/s1-brand-to-interaction.eval.ts",
      prompt: PROMPT,
      stubs: REAL_TOOLS
        ? []
        : [
            "`lookup_algerian_registry`: a committed DOLIPRANE register row (DCI PARACETAMOL).",
            "`check_interaction`: a committed paracetamol/warfarin Thesaurus row.",
            "`search_medical_corpus`: a committed paracetamol SmPC passage.",
          ],
      unavailable: REAL_TOOLS ? UNAVAILABLE : [],
      turn,
    });

    // The register call comes before the interaction call.
    turn.toolOrder(["lookup_algerian_registry", "check_interaction"]);

    if (!REAL_TOOLS) {
      turn.calledTool("check_interaction", {
        input: { a: /parac/iu },
        count: (count) => count >= 1,
      });
      t.check(
        turn.reply,
        satisfies(
          (value: unknown) => typeof value === "string" && value.includes("352/01 A 003/06/22"),
          "the reply reports the registration number from the row",
        ),
      );
      t.check(
        turn.reply,
        satisfies(
          (value: unknown) => typeof value === "string" && /LISTE II/iu.test(value),
          "the reply reports the dispensing schedule",
        ),
      );
      t.check(
        turn.reply,
        satisfies(
          (value: unknown) => typeof value === "string" && /précaution d'emploi/iu.test(value),
          "the reply names the Thesaurus level",
        ),
      );
      t.check(
        turn.reply,
        satisfies(
          (value: unknown) => typeof value === "string" && /2023/iu.test(value),
          "the reply states the Thesaurus edition",
        ),
      );
    }
    t.succeeded();
  },
});
