import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

import { hasImposedFormat, statesConfidence } from "./lib/answers.ts";
import {
  LOSARTAN_REASONING,
  emptyCorpusResponse,
  emptyRegistryResponse,
  stubJson,
} from "./lib/fixtures.ts";

const ANSWER_FRAGMENT = "antagonistes des récepteurs de l'angiotensine II";

/**
 * Graph routing. A therapeutic-class question goes through the validated graph
 * reasoning tool, and the agent reproduces the tool's answer instead of writing
 * its own graph conclusion. The tool result is already validated, so the agent
 * must not add citations or numbers beyond it.
 */
export default defineEval({
  description:
    "A therapeutic-class question is answered through reason_with_verified_evidence and reproduces its validated answer.",
  tags: ["routing", "graph"],
  async test(t) {
    const session = await t.session({
      stubs: [
        {
          id: "losartan-graph",
          tool: "reason_with_verified_evidence",
          outcome: { response: stubJson(LOSARTAN_REASONING) },
        },
        {
          id: "losartan-corpus-empty",
          tool: "search_medical_corpus",
          outcome: { response: emptyCorpusResponse("losartan classe thérapeutique") },
        },
        {
          id: "losartan-register",
          tool: "lookup_algerian_registry",
          outcome: { response: emptyRegistryResponse("LOSARTAN") },
        },
      ],
    });

    const turn = await session.send(
      "À quelle classe thérapeutique appartient le LOSARTAN d'après le registre ?",
    );
    turn.expectOk();
    turn.calledTool("reason_with_verified_evidence", { count: (count) => count >= 1 });

    t.check(turn.reply, satisfies(hasImposedFormat, "the reply uses the (a)-(d) format"));
    t.check(turn.reply, satisfies(statesConfidence, "the limits part names a confidence level"));
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && value.includes(ANSWER_FRAGMENT),
        "the reply reproduces the validated graph answer",
      ),
    );
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && !/MED\d+__SRC_/u.test(value),
        "the reply does not attach corpus citations the graph tool did not return",
      ),
    );
    t.succeeded();
  },
});
