/**
 * Per-plan assistant quotas.
 *
 * The assistant is metered in tokens, not messages: one turn can cost a few
 * hundred tokens or a full document read, so a message count says nothing
 * about cost. The three windows are rolling, and each one catches a different
 * shape of abuse:
 *
 * - five hours bounds a single burst,
 * - the week bounds heavy daily use,
 * - the month bounds the subscription itself.
 *
 * A limit of `null` means the window is not capped for that plan.
 */

export const AGENT_QUOTA_WINDOWS = ["fiveHours", "weekly", "monthly"] as const;
export type AgentQuotaWindow = (typeof AGENT_QUOTA_WINDOWS)[number];

export const AGENT_QUOTA_WINDOW_MS: Readonly<Record<AgentQuotaWindow, number>> = {
  fiveHours: 5 * 60 * 60 * 1_000,
  weekly: 7 * 24 * 60 * 60 * 1_000,
  monthly: 30 * 24 * 60 * 60 * 1_000,
};

export interface AgentQuotaWindowUsage {
  readonly window: AgentQuotaWindow;
  /** Total tokens (input + output) allowed in the window; `null` is unlimited. */
  readonly tokenLimit: number | null;
  readonly tokensUsed: number;
  readonly callsUsed: number;
}

/** The signed-in account's quota, as shown in account settings. */
export interface AgentQuotaSnapshot {
  readonly generatedAt: string;
  /** The live plan, or `null` when the account has none. */
  readonly planId: string | null;
  readonly planName: string | null;
  /** True for administrators and sponsored accounts: the windows are not capped. */
  readonly unlimited: boolean;
  readonly windows: readonly AgentQuotaWindowUsage[];
}
