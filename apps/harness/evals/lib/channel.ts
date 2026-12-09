/**
 * Authenticated access to the local agent channel.
 *
 * The Eve channel only admits HTTP Basic callers that hold the shared proxy
 * secret (`agent/channels/eve.ts`). `eve eval` starts the agent server in this
 * process environment, so the eval runner can reuse the same secret. Never
 * hard-code it and never print it: a missing secret must fail the run with a
 * setup message instead of producing anonymous 401s.
 */

const PROXY_USERNAME = "ghostinit-web-proxy";

export function evalAuthHeaders(): Record<string, string> {
  const secret = process.env.EVE_INTERNAL_AUTH_SECRET?.trim();
  if (!secret || secret.startsWith("REPLACE_WITH")) {
    throw new Error(
      "EVE_INTERNAL_AUTH_SECRET is not configured. Run the evals with " +
        "`bun --env-file=../../.env.local run eval` from apps/harness.",
    );
  }
  return {
    authorization: `Basic ${Buffer.from(`${PROXY_USERNAME}:${secret}`, "utf8").toString("base64")}`,
  };
}
