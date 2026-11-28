// @allow-long 180: one aggregate read model joining plan entitlements with metered usage
import "server-only";
import { desc, eq, gt, gte, sql } from "drizzle-orm";
import {
  AGENT_QUOTA_WINDOWS,
  AGENT_QUOTA_WINDOW_MS,
  type AdminOverviewPlanQuota,
  type AgentQuotaWindow,
} from "@repo/contracts";
import { agentAiUsage, db, plans, subscriptions } from "@repo/database";
import { agentPlanQuotaLimitsForId } from "../../harness/quota";

type WindowTotals = Record<AgentQuotaWindow, number>;

interface PlanAccumulator {
  planId: string;
  planName: string;
  subscribers: number;
  tokens: WindowTotals;
  calls: WindowTotals;
}

function emptyTotals(): WindowTotals {
  return { fiveHours: 0, weekly: 0, monthly: 0 };
}

function isMissingUsageTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = Reflect.get(error, "code");
  if (code === "42P01") return true;
  return isMissingUsageTable(Reflect.get(error, "cause"));
}

/**
 * Per-plan assistant quotas with the usage of each plan's active subscribers.
 *
 * A user can hold more than one subscription row, so the highest tier wins,
 * mirroring how admission resolves the entitlement. Usage is only read from the
 * monthly window because it contains the other two; the windows are then summed
 * per plan in one pass.
 */
export async function loadPlanQuotas(now: Date): Promise<AdminOverviewPlanQuota[]> {
  const monthlyAgo = new Date(now.getTime() - AGENT_QUOTA_WINDOW_MS.monthly);

  const [planRows, subscriberRows, usageRows] = await Promise.all([
    db
      .select({ planId: plans.id, planName: plans.name })
      .from(plans)
      .where(eq(plans.active, true))
      .orderBy(desc(plans.tier)),
    db
      .select({
        userId: subscriptions.userId,
        planId: subscriptions.planId,
        planName: plans.name,
      })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(gt(subscriptions.currentPeriodEnd, now))
      .orderBy(desc(plans.tier)),
    (async () => {
      try {
        return await db
          .select({
            userId: agentAiUsage.userId,
            fiveHoursTokens: sql<string>`coalesce(sum(${agentAiUsage.inputTokens} + ${agentAiUsage.outputTokens}) filter (where ${agentAiUsage.occurredAt} >= ${new Date(now.getTime() - AGENT_QUOTA_WINDOW_MS.fiveHours)}), 0)::bigint`,
            fiveHoursCalls: sql<string>`count(${agentAiUsage.id}) filter (where ${agentAiUsage.occurredAt} >= ${new Date(now.getTime() - AGENT_QUOTA_WINDOW_MS.fiveHours)})::bigint`,
            weeklyTokens: sql<string>`coalesce(sum(${agentAiUsage.inputTokens} + ${agentAiUsage.outputTokens}) filter (where ${agentAiUsage.occurredAt} >= ${new Date(now.getTime() - AGENT_QUOTA_WINDOW_MS.weekly)}), 0)::bigint`,
            weeklyCalls: sql<string>`count(${agentAiUsage.id}) filter (where ${agentAiUsage.occurredAt} >= ${new Date(now.getTime() - AGENT_QUOTA_WINDOW_MS.weekly)})::bigint`,
            monthlyTokens: sql<string>`coalesce(sum(${agentAiUsage.inputTokens} + ${agentAiUsage.outputTokens}), 0)::bigint`,
            monthlyCalls: sql<string>`count(${agentAiUsage.id})::bigint`,
          })
          .from(agentAiUsage)
          .where(gte(agentAiUsage.occurredAt, monthlyAgo))
          .groupBy(agentAiUsage.userId);
      } catch (error) {
        if (!isMissingUsageTable(error)) throw error;
        return [];
      }
    })(),
  ]);

  const usageByUser = new Map(
    usageRows
      .filter((row): row is typeof row & { userId: string } => row.userId !== null)
      .map((row) => [
        row.userId,
        {
          tokens: {
            fiveHours: Number(row.fiveHoursTokens),
            weekly: Number(row.weeklyTokens),
            monthly: Number(row.monthlyTokens),
          },
          calls: {
            fiveHours: Number(row.fiveHoursCalls),
            weekly: Number(row.weeklyCalls),
            monthly: Number(row.monthlyCalls),
          },
        },
      ]),
  );

  const byPlan = new Map<string, PlanAccumulator>();
  // Every active plan is listed, so an administrator sees the ladder even before
  // the first subscriber arrives. Subscribers on a retired plan still count.
  for (const row of planRows) {
    byPlan.set(row.planId, {
      planId: row.planId,
      planName: row.planName,
      subscribers: 0,
      tokens: emptyTotals(),
      calls: emptyTotals(),
    });
  }
  const seenUsers = new Set<string>();
  for (const row of subscriberRows) {
    if (seenUsers.has(row.userId)) continue;
    seenUsers.add(row.userId);
    let accumulator = byPlan.get(row.planId);
    if (!accumulator) {
      accumulator = {
        planId: row.planId,
        planName: row.planName,
        subscribers: 0,
        tokens: emptyTotals(),
        calls: emptyTotals(),
      };
      byPlan.set(row.planId, accumulator);
    }
    accumulator.subscribers += 1;
    const usage = usageByUser.get(row.userId);
    if (!usage) continue;
    for (const window of AGENT_QUOTA_WINDOWS) {
      accumulator.tokens[window] += usage.tokens[window];
      accumulator.calls[window] += usage.calls[window];
    }
  }

  return [...byPlan.values()].map((accumulator) => {
    const limits = agentPlanQuotaLimitsForId(accumulator.planId);
    return {
      planId: accumulator.planId,
      planName: accumulator.planName,
      subscribers: accumulator.subscribers,
      windows: AGENT_QUOTA_WINDOWS.map((window) => ({
        window,
        tokenLimit: limits?.find((limit) => limit.window === window)?.tokenLimit ?? null,
        tokensUsed: accumulator.tokens[window],
        callsUsed: accumulator.calls[window],
      })),
    } satisfies AdminOverviewPlanQuota;
  });
}
