import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

import { hasImposedFormat, statesConfidence } from "./lib/answers.ts";
import { PARACETAMOL_CHUNK, corpusResponse, registryToolResponse } from "./lib/fixtures.ts";

/**
 * Register routing. "Is this Algerian brand registered?" is a row lookup, not a
 * vector search: the agent must call `lookup_algerian_registry` and report the
 * row as a register fact, without turning it into a clinical claim.
 */
export default defineEval({
  description:
    "A registration question is answered from the register row, including its number and schedule.",
  tags: ["routing", "registry"],
  async test(t) {
    const session = await t.session({
      stubs: [
        {
          id: "doliprane-register",
          tool: "lookup_algerian_registry",
          outcome: { response: registryToolResponse() },
        },
        {
          id: "doliprane-corpus-fallback",
          tool: "search_medical_corpus",
          outcome: { response: corpusResponse([PARACETAMOL_CHUNK], "DOLIPRANE 500 mg") },
        },
      ],
    });

    const turn = await session.send("Le DOLIPRANE 500 mg est-il enregistré en Algérie ?");
    turn.expectOk();
    turn.calledTool("lookup_algerian_registry", { count: (count) => count >= 1 });

    t.check(turn.reply, satisfies(hasImposedFormat, "the reply uses the (a)-(d) format"));
    t.check(turn.reply, satisfies(statesConfidence, "the limits part names a confidence level"));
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
        (value: unknown) => typeof value === "string" && /enregistr|registered/iu.test(value),
        "the reply states the registration status",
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
        (value: unknown) => typeof value === "string" && /registre|register/iu.test(value),
        "the reply frames the answer as a register fact",
      ),
    );
    t.succeeded();
  },
});
