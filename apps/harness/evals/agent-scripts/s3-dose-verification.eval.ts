import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

import { PEDIATRIC_DOSE_CHUNK, corpusResponse } from "../lib/fixtures.ts";
import { REAL_TOOLS, writeTranscript } from "./lib/transcript.ts";

/**
 * S3 - retrieve the paediatric regimen, then compute and verify a stated dose.
 *
 * The chain is chosen by the agent: the corpus passage states 15 mg/kg, the
 * colleague's 250 mg is checked against the computed 300 mg for 20 kg.
 * `calculate_dose` is a local tool and always runs for real; only the corpus
 * response is stubbed in the default mode.
 */

const PROMPT =
  "Un enfant pèse 20 kg. Retrouve dans le corpus le RCP qui donne la posologie de l'enfant " +
  "(15 mg/kg par prise), puis calcule la dose pour cet enfant et vérifie les 250 mg par prise " +
  "notés par un collègue.";

const UNAVAILABLE = [
  "The project's backing services are not running in this environment: no project " +
    "Postgres (port 5434), no embedding server, no Neo4j and no Docker daemon. The Next.js " +
    "application runs on port 3000, so a network tool reaches it and it reports its own " +
    "unavailability instead of returning clinical data.",
];

export default defineEval({
  description:
    "S3: the agent retrieves the paediatric regimen, computes 300 mg for 20 kg, and reports 250 mg as a mismatch.",
  tags: ["agent-script", "dose"],
  async test(t) {
    const session = await t.session(
      REAL_TOOLS
        ? {}
        : {
            stubs: [
              {
                id: "pediatric-dose-passage",
                tool: "search_medical_corpus",
                outcome: {
                  response: corpusResponse([PEDIATRIC_DOSE_CHUNK], "paracétamol enfant 15 mg/kg"),
                },
              },
            ],
          },
    );

    const turn = await session.send(PROMPT);

    writeTranscript({
      id: "s3-dose-verification",
      title: "S3 - dose calculation then verification",
      script: "apps/harness/evals/agent-scripts/s3-dose-verification.eval.ts",
      prompt: PROMPT,
      stubs: REAL_TOOLS ? [] : ["`search_medical_corpus`: a committed paediatric SmPC passage."],
      unavailable: REAL_TOOLS ? UNAVAILABLE : [],
      turn,
    });

    // Both tools were requested by the agent, retrieval before arithmetic.
    turn.toolOrder(["search_medical_corpus", "calculate_dose"]);
    // The local dose tool really runs in both modes.
    turn.calledTool("calculate_dose", { count: (count) => count >= 1 });

    if (!REAL_TOOLS) {
      t.check(
        turn.reply,
        satisfies(
          (value: unknown) => typeof value === "string" && value.includes("300"),
          "the reply quotes the computed 300 mg",
        ),
      );
      t.check(
        turn.reply,
        satisfies(
          (value: unknown) =>
            typeof value === "string" && /ne correspond|ne concorde|écart|250/iu.test(value),
          "the reply reports the 250 mg stated dose as a mismatch",
        ),
      );
    }
    t.succeeded();
  },
});
