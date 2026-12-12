import { defineHook } from "eve/hooks";

import { uploadStagingScript } from "../lib/upload-staging.ts";

/**
 * Keeps `pharmeazor_uploads` in sync with the files the user uploaded.
 *
 * Eve stages every inbound attachment under `.eve/attachments` before the
 * first model step of the turn, so `turn.started` is the earliest point where
 * the mirror can see them, and it finishes before the model runs: the agent
 * finds the upload in the same turn it was sent.
 *
 * A failed mirror does not fail the turn. The original files stay readable at
 * their Eve paths, so the agent can still answer; the failure is logged with
 * the sandbox output instead of hiding the user's request behind a hook error.
 */
export default defineHook({
  events: {
    async "turn.started"(_event, ctx) {
      const sandbox = await ctx.getSandbox();
      const result = await sandbox.run({ command: uploadStagingScript() });
      if (result.exitCode !== 0) {
        console.error("pharmeazor_uploads staging failed", {
          sessionId: ctx.session.id,
          exitCode: result.exitCode,
          stderr: result.stderr.slice(-2_000),
        });
      }
    },
  },
});
