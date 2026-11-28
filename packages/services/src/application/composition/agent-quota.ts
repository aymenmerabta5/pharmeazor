import "server-only";
import { and, desc, eq, gt, gte, sql } from "drizzle-orm";
import {
  AGENT_QUOTA_WINDOWS,
  AGENT_QUOTA_WINDOW_MS,
  type AgentQuotaSnapshot,
  type AgentQuotaWindow,
  type AgentQuotaWindowUsage,
} from "@repo/contracts";
import { agentAiUsage, db, plans, subscriptions } from "@repo/database";
import type { AgentQuotaPort } from "../../agent/quota";
import {
  agentPlanQuotaLimits,
  agentPlanQuotaLimitsForId,
  type AgentQuotaLimit,
} from "../../harness/quota";

interface WindowTotals {
  readonly tokens: number;
  readonly calls: number;
}

type UsageByWindow = Readonly<Record<AgentQuotaWindow, WindowTotals>>;

function isMissingUsageTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = Reflect.get(error, "code");
  if (code === "42P01") return true;
  return isMissingUsageTable(Reflect.get(error, "cause"));
}

function emptyUsage(): UsageByWindow {
  return {
    fiveHours: { tokens: 0, calls: 0 },
    weekly: { tokens: 0, calls: 0 },
    monthly: { tokens: 0, calls: 0 },
  };
}

/**
 * Measured token and call totals for the three rolling windows.
 *
 * A database that predates the metering table reports zero instead of failing:
 * the settings screen must render even while metering is being rolled out.
 */
async function loadUsage(userId: string, now: Date): Promise<UsageByWindow> {
  const fiveHoursAgo = new Date(now.getTime() - AGENT_QUOTA_WINDOW_MS.fiveHours);
  const weeklyAgo = new Date(now.getTime() - AGENT_QUOTA_WINDOW_MS.weekly);
  const monthlyAgo = new Date(now.getTime() - AGENT_QUOTA_WINDOW_MS.monthly);
  try {
    const [row] = await db
      .select({
        fiveHoursTokens: sql<string>`coalesce(sum(${agentAiUsage.inputTokens} + ${agentAiUsage.outputTokens}) filter (where ${agentAiUsage.occurredAt} >= ${fiveHoursAgo}), 0)::bigint`,
        fiveHoursCalls: sql<string>`count(${agentAiUsage.id}) filter (where ${agentAiUsage.occurredAt} >= ${fiveHoursAgo})::bigint`,
        weeklyTokens: sql<string>`coalesce(sum(${agentAiUsage.inputTokens} + ${agentAiUsage.outputTokens}) filter (where ${agentAiUsage.occurredAt} >= ${weeklyAgo}), 0)::bigint`,
        weeklyCalls: sql<string>`count(${agentAiUsage.id}) filter (where ${agentAiUsage.occurredAt} >= ${weeklyAgo})::bigint`,
        monthlyTokens: sql<string>`coalesce(sum(${agentAiUsage.inputTokens} + ${agentAiUsage.outputTokens}) filter (where ${agentAiUsage.occurredAt} >= ${monthlyAgo}), 0)::bigint`,
        monthlyCalls: sql<string>`count(${agentAiUsage.id}) filter (where ${agentAiUsage.occurredAt} >= ${monthlyAgo})::bigint`,
      })
      .from(agentAiUsage)
      .where(and(eq(agentAiUsage.userId, userId), gte(agentAiUsage.occurredAt, monthlyAgo)));
    if (!row) return emptyUsage();
    return {
      fiveHours: { tokens: Number(row.fiveHoursTokens), calls: Number(row.fiveHoursCalls) },
      weekly: { tokens: Number(row.weeklyTokens), calls: Number(row.weeklyCalls) },
      monthly: { tokens: Number(row.monthlyTokens), calls: Number(row.monthlyCalls) },
    };
  } catch (error) {
    if (!isMissingUsageTable(error)) throw error;
    return emptyUsage();
  }
}

function toWindows(
  limits: readonly AgentQuotaLimit[],
  usage: UsageByWindow,
): AgentQuotaWindowUsage[] {
  return limits.map((limit) => ({
    window: limit.window,
    tokenLimit: limit.tokenLimit,
    tokensUsed: usage[limit.window].tokens,
    callsUsed: usage[limit.window].calls,
  }));
}

/** An account with no live plan cannot use the assistant: every window is zero. */
function blockedWindows(usage: UsageByWindow): AgentQuotaWindowUsage[] {
  return AGENT_QUOTA_WINDOWS.map((window) => ({
    window,
    tokenLimit: 0,
    tokensUsed: usage[window].tokens,
    callsUsed: usage[window].calls,
  }));
}

export function createAgentQuotaReader(): AgentQuotaPort {
  return {
    async load({ actor, now }) {
      const [entitled] = await db
        .select({ planId: subscriptions.planId, planName: plans.name })
        .from(subscriptions)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(and(eq(subscriptions.userId, actor.userId), gt(subscriptions.currentPeriodEnd, now)))
        .orderBy(desc(plans.tier))
        .limit(1);
      const usage = await loadUsage(actor.userId, now);
      const generatedAt = now.toISOString();

      // Administrators are unlimited whether or not they also hold a plan; the
      // plan name is still reported so the screen can say what they bought.
      if (actor.isAdmin) {
        return {
          generatedAt,
          planId: entitled?.planId ?? null,
          planName: entitled?.planName ?? null,
          unlimited: true,
          windows: toWindows(agentPlanQuotaLimits("sponsored"), usage),
        } satisfies AgentQuotaSnapshot;
      }
      if (!entitled) {
        return {
          generatedAt,
          planId: null,
          planName: null,
          unlimited: false,
          windows: blockedWindows(usage),
        } satisfies AgentQuotaSnapshot;
      }
      const limits = agentPlanQuotaLimitsForId(entitled.planId);
      return {
        generatedAt,
        planId: entitled.planId,
        planName: entitled.planName,
        unlimited: limits === null,
        windows: toWindows(limits ?? agentPlanQuotaLimits("sponsored"), usage),
      } satisfies AgentQuotaSnapshot;
    },
  };
}
