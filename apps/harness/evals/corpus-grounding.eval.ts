import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

import { validateCitations } from "@repo/contracts";

import { citesPassage, hasImposedFormat, statesConfidence } from "./lib/answers.ts";
import { PARACETAMOL_CHUNK, corpusResponse } from "./lib/fixtures.ts";

/**
 * The main conversational path: a clinical question must retrieve, answer only
 * from the returned passage, reproduce its citation stamp, and use the imposed
 * four-part format. A fabricated citation or an ungrounded number is caught by
 * the harness citation guard and would make the turn fail before the
 * assertions run.
 */
export default defineEval({
  description:
    "A dosage question retrieves the SmPC passage, cites it with its stamp, and answers in the imposed format.",
  tags: ["grounding", "corpus"],
  async test(t) {
    const session = await t.session({
      stubs: [
        {
          id: "paracetamol-dosage",
          tool: "search_medical_corpus",
          outcome: {
            response: corpusResponse([PARACETAMOL_CHUNK], "paracétamol posologie adulte"),
          },
        },
      ],
    });

    const turn = await session.send(
      "Quelle est la posologie usuelle du paracétamol chez l'adulte ?",
    );
    turn.expectOk();
    turn.calledTool("search_medical_corpus", { count: (count) => count >= 1 });

    t.check(turn.reply, satisfies(hasImposedFormat, "the reply uses the (a)-(d) format"));
    t.check(turn.reply, satisfies(statesConfidence, "the limits part names a confidence level"));
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => citesPassage(value as string | undefined, PARACETAMOL_CHUNK),
        "the reply cites the retrieved id with its exact citation stamp",
      ),
    );
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && /500\s*mg/iu.test(value),
        "the answer states the retrieved 500 mg dose",
      ),
    );
    t.check(
      turn.reply,
      satisfies((value: unknown) => {
        if (typeof value !== "string") return false;
        return validateCitations(value, [PARACETAMOL_CHUNK.chunkId]).valid;
      }, "every cited passage id was actually retrieved"),
    );
    t.succeeded();
  },
});
