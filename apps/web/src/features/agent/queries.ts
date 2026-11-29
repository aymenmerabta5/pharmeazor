import { useEveAgent, type UseEveAgentOptions } from "eve/react";
import { installEveFacadeFetch } from "@/lib/eve-facade-fetch";

// The Eve client appends its protocol prefix (`/eve/v1`) to the base URL.
// Rewrite that suffix before the request leaves the browser so the facade is
// always called at its canonical `/api/agent/harness/v1/*` path.
installEveFacadeFetch();

/**
 * Keep streaming state, subscriptions and cancellation owned by the Eve SDK.
 */
export function useAgentSession(options: Omit<UseEveAgentOptions, "baseUrl"> = {}) {
  return useEveAgent({ ...options, baseUrl: "/api/agent/harness/v1" });
}
