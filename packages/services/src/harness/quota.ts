import {
  AGENT_QUOTA_WINDOWS,
  BILLING_PLAN_IDS,
  type AgentQuotaWindow,
  type BillingPlanId,
} from "@repo/contracts";
import type { AgentPlan } from "./admission";

/**
 * Rolling token budgets per plan family.
 *
 * The yearly plans are the same tier billed differently, so they share the
 * monthly budget instead of inventing a second ladder. Values are total tokens
 * (input + output) and are deliberately generous enough for real document work
 * while still bounding a runaway loop.
 */
const PLAN_FAMILY_TOKEN_LIMITS = {
  basic: { fiveHours: 60_000, weekly: 400_000, monthly: 1_200_000 },
  standard: { fiveHours: 200_000, weekly: 1_200_000, monthly: 4_000_000 },
  pro: { fiveHours: 600_000, weekly: 4_000_000, monthly: 12_000_000 },
} as const satisfies Record<string, Record<AgentQuotaWindow, number>>;

export interface AgentQuotaLimit {
  readonly window: AgentQuotaWindow;
  /** Total tokens allowed in the window; `null` is unlimited. */
  readonly tokenLimit: number | null;
}

export interface AgentQuotaUsage {
  readonly window: AgentQuotaWindow;
  readonly tokens: number;
}

export type AgentQuotaDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly window: AgentQuotaWindow };

function planFamily(plan: AgentPlan): keyof typeof PLAN_FAMILY_TOKEN_LIMITS | null {
  if (plan === "sponsored") return null;
  if (plan.startsWith("basic")) return "basic";
  if (plan.startsWith("standard")) return "standard";
  return "pro";
}

/**
 * The quotas a resolved plan grants.
 *
 * A sponsored account (an administrator without a subscription) is unlimited:
 * it is the account that has to be able to inspect the assistant when a
 * customer reports a problem.
 */
export function agentPlanQuotaLimits(plan: AgentPlan): readonly AgentQuotaLimit[] {
  const family = planFamily(plan);
  return AGENT_QUOTA_WINDOWS.map((window) => ({
    window,
    tokenLimit: family === null ? null : PLAN_FAMILY_TOKEN_LIMITS[family][window],
  }));
}

/**
 * Same contract for a stored plan id, which may be an id this build does not
 * know (an operator can seed a custom row). Unknown ids report `null` so the
 * caller renders "not metered" instead of inventing a limit.
 */
export function agentPlanQuotaLimitsForId(planId: string): readonly AgentQuotaLimit[] | null {
  if (planId === "sponsored") return agentPlanQuotaLimits("sponsored");
  if (!(BILLING_PLAN_IDS as readonly string[]).includes(planId)) return null;
  return agentPlanQuotaLimits(planId as BillingPlanId);
}

/**
 * Compare measured usage against the plan's budgets.
 *
 * The check is inclusive: a window that has already consumed its limit blocks
 * the next operation. Windows are independent, so the smallest exhausted one
 * decides the answer.
 */
export function evaluateAgentQuota(
  limits: readonly AgentQuotaLimit[],
  usage: readonly AgentQuotaUsage[],
): AgentQuotaDecision {
  const used = new Map(usage.map((entry) => [entry.window, entry.tokens]));
  for (const limit of limits) {
    if (limit.tokenLimit === null) continue;
    if ((used.get(limit.window) ?? 0) >= limit.tokenLimit) {
      return { ok: false, window: limit.window };
    }
  }
  return { ok: true };
}
