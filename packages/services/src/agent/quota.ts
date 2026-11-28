import type { AgentQuotaSnapshot } from "@repo/contracts";

/**
 * The signed-in account's own assistant quota.
 *
 * This is deliberately separate from the administrator overview: a customer
 * reads their own windows, an administrator reads every plan. The actor is
 * resolved from the session, never from a request parameter.
 */
export interface AgentQuotaActor {
  readonly userId: string;
  /** Administrators are never metered; they have to be able to reproduce issues. */
  readonly isAdmin: boolean;
}

export interface AgentQuotaPort {
  load(input: { readonly actor: AgentQuotaActor; readonly now: Date }): Promise<AgentQuotaSnapshot>;
}

export interface AgentQuotaService {
  snapshot(actor: AgentQuotaActor): Promise<AgentQuotaSnapshot>;
}

export function createAgentQuotaService(dependencies: {
  readonly quota: AgentQuotaPort;
}): AgentQuotaService {
  return {
    async snapshot(actor) {
      return await dependencies.quota.load({ actor, now: new Date() });
    },
  };
}
