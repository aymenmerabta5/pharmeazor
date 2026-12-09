import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

import { hasImposedFormat, statesConfidence } from "./lib/answers.ts";
import { PARACETAMOL_CHUNK, corpusResponse, interactionToolResponse } from "./lib/fixtures.ts";

/**
 * Interaction routing. The pair belongs to the ANSM Thesaurus, whose rows carry
 * a ranked level and risk text; the agent must quote them and name the edition
 * instead of paraphrasing a remembered interaction.
 */
export default defineEval({
  description:
    "An interaction question quotes the Thesaurus level, risk text, source, and edition.",
  tags: ["routing", "interaction"],
  async test(t) {
    const session = await t.session({
      stubs: [
        {
          id: "paracetamol-warfarin",
          tool: "check_interaction",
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
    });

    const turn = await session.send(
      "Puis-je associer le paracétamol et la warfarine chez un patient sous antivitamine K ?",
    );
    turn.expectOk();
    turn.calledTool("check_interaction", { count: (count) => count >= 1 });

    t.check(turn.reply, satisfies(hasImposedFormat, "the reply uses the (a)-(d) format"));
    t.check(turn.reply, satisfies(statesConfidence, "the limits part names a confidence level"));
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && /précaution d'emploi/iu.test(value),
        "the reply names the ranked Thesaurus level",
      ),
    );
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && /ANSM/iu.test(value),
        "the reply names the source",
      ),
    );
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && /septembre 2023/iu.test(value),
        "the reply states the Thesaurus edition",
      ),
    );
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && /INR|hémorragi/iu.test(value),
        "the reply quotes the risk text",
      ),
    );
    t.succeeded();
  },
});
