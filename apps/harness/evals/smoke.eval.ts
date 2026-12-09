import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";

/**
 * Infrastructure smoke test: the channel admits the eval runner and a turn
 * settles. This is not a behaviour eval; it exists so an authentication or
 * server-startup failure is reported as one line instead of as eight
 * unexplained trajectory failures.
 */
export default defineEval({
  description: "The authenticated eval runner reaches the agent and a turn settles.",
  tags: ["smoke"],
  async test(t) {
    const turn = await t.send("Bonjour, réponds en une phrase.");
    t.succeeded();
    t.check(
      turn.reply,
      satisfies(
        (value: unknown) => typeof value === "string" && value.trim().length > 0,
        "the agent replied",
      ),
    );
  },
});
