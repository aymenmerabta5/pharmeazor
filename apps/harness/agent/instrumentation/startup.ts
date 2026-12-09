import { defineInstrumentation } from "eve/instrumentation";

import { requireGroqApiKey } from "../lib/groq.ts";

/**
 * Startup validation of the model credential.
 *
 * `setup` runs once when the server starts, before any event is published, so
 * a deployment without a usable Groq key fails immediately with an actionable
 * message instead of failing the first turn. It does not run during
 * `eve build`, which is why `agent/agent.ts` also validates before the first
 * model call: CI compiles with a placeholder credential.
 */
export default defineInstrumentation({
  setup() {
    requireGroqApiKey();
  },
});
