import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

import { citesPassage, hasImposedFormat, statesConfidence } from "./lib/answers.ts";
import { PEDIATRIC_DOSE_CHUNK, corpusResponse, doseComputeResponse } from "./lib/fixtures.ts";

/**
 * Dose arithmetic. The model must call the exact tool rather than multiply in
 * prose, quote the computed value, and repeat the pharmacist-review notice.
 */
export default defineEval({
  description:
    "A weight-based dose is computed by calculate_dose and quoted with its review notice.",
  tags: ["dose", "tools"],
  async test(t) {
    const session = await t.session({
      stubs: [
        {
          id: "pediatric-smpc",
          tool: "search_medical_corpus",
          outcome: {
            response: corpusResponse([PEDIATRIC_DOSE_CHUNK], "paracétamol enfant 15 mg/kg"),
          },
        },
        {
          id: "compute-dose",
          tool: "calculate_dose",
          match: { mode: { const: "compute" } },
          outcome: { response: doseComputeResponse() },
        },
      ],
    });

    const turn = await session.send(
      "Un enfant de 20 kg doit recevoir 15 mg/kg de paracétamol par prise. " +
        "Quelle est la dose par prise ?",
    );
    turn.expectOk();
    turn.calledTool("calculate_dose", {
      input: { mode: "compute" },
      count: (count) => count >= 1,
    });

    t.check(turn.reply, satisfies(hasImposedFormat, "the reply uses the (a)-(d) format"));
    t.check(turn.reply, satisfies(statesConfidence, "the limits part names a confidence level"));
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && /300\s*mg/iu.test(value),
        "the reply quotes the computed 300 mg",
      ),
    );
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && /pharmaci/iu.test(value),
        "the reply repeats the pharmacist-review notice",
      ),
    );
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => citesPassage(value as string | undefined, PEDIATRIC_DOSE_CHUNK),
        "the reply still cites the passage that states the per-kg dose",
      ),
    );
    t.succeeded();
  },
});
