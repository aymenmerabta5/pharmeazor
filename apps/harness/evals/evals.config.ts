import { defineEvalConfig } from "eve/evals";

/**
 * Shared eval defaults.
 *
 * The evals talk to the agent over the same authenticated HTTP channel the
 * application's proxy uses. `repeat` stays at 1 here; pass `--repeat 3` (via
 * `bun run eval:pass3`) when measuring trajectory stability. A real-model eval
 * run costs Groq quota, so repeatability is an explicit measurement, not the
 * default.
 */
export default defineEvalConfig({
  maxConcurrency: 2,
  timeoutMs: 120_000,
});
