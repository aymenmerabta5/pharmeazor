// @allow-long 360: one read-only aggregate read model for the admin dashboard
import "server-only";
import { and, count, eq, gt, gte, isNull, sql } from "drizzle-orm";
import type {
  AdminOverview,
  AdminOverviewAiModel,
  AdminOverviewAiUser,
  AdminOverviewCountPoint,
  AdminOverviewCurrencyTotal,
  AdminOverviewDays,
  AdminOverviewInput,
  AdminOverviewPlanCount,
  AdminOverviewRevenueDay,
  AdminOverviewStatusCount,
} from "@repo/contracts";
import {
  agentAiUsage,
  db,
  invoices,
  manualPayments,
  plans,
  sessions,
  subscriptions,
  users,
} from "@repo/database";
import { aiModelPrice, estimateAiCostUsd } from "../../admin/ai-pricing";
import { loadPlanQuotas } from "./admin-overview-quota";

const DAY_MS = 86_400_000;

function toSafeInteger(value: unknown): number {
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.round(number)));
}

function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dayKeys(days: AdminOverviewDays, now: Date): string[] {
  const start = addUtcDays(startOfUtcDay(now), -(days - 1));
  return Array.from({ length: days }, (_, index) => utcDayKey(addUtcDays(start, index)));
}

function mergeCurrencyTotals(
  rows: readonly { readonly currency: string | null; readonly amountMinor: unknown }[],
): AdminOverviewCurrencyTotal[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    const currency = (row.currency ?? "USD").trim().toUpperCase() || "USD";
    totals.set(currency, (totals.get(currency) ?? 0) + toSafeInteger(row.amountMinor));
  }
  return [...totals.entries()]
    .map(([currency, amountMinor]) => ({ currency, amountMinor }))
    .sort((left, right) => right.amountMinor - left.amountMinor);
}

function mergeRevenueDays(
  rows: readonly {
    readonly date: string;
    readonly currency: string | null;
    readonly amountMinor: unknown;
  }[],
): AdminOverviewRevenueDay[] {
  const totals = new Map<string, AdminOverviewRevenueDay>();
  for (const row of rows) {
    const currency = (row.currency ?? "USD").trim().toUpperCase() || "USD";
    const key = row.date + "|" + currency;
    const current = totals.get(key);
    totals.set(key, {
      date: row.date,
      currency,
      amountMinor: (current?.amountMinor ?? 0) + toSafeInteger(row.amountMinor),
    });
  }
  return [...totals.values()].sort((left, right) =>
    left.date === right.date
      ? left.currency.localeCompare(right.currency)
      : left.date.localeCompare(right.date),
  );
}

function fillCountSeries(
  days: AdminOverviewDays,
  now: Date,
  rows: readonly { readonly date: string; readonly count: unknown }[],
): AdminOverviewCountPoint[] {
  const counts = new Map(rows.map((row) => [row.date, toSafeInteger(row.count)]));
  return dayKeys(days, now).map((date) => ({ date, count: counts.get(date) ?? 0 }));
}

function isMissingUsageTable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = Reflect.get(error, "code");
  if (code === "42P01") return true;
  return isMissingUsageTable(Reflect.get(error, "cause"));
}

interface AiUsageRow {
  readonly date?: string;
  readonly provider: string;
  readonly model: string;
  readonly userId?: string | null;
  readonly name?: string | null;
  readonly email?: string | null;
  readonly calls: unknown;
  readonly inputTokens: unknown;
  readonly outputTokens: unknown;
  readonly cacheReadTokens: unknown;
  readonly providerCostUsdMicros: unknown;
}

interface MutableAiDay {
  readonly date: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number;
}

interface AiModelAggregate {
  readonly provider: string;
  readonly model: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  estimatedCostUsd: number;
  providerReportedCostUsd: number;
}

function addToModelAggregate(
  aggregates: Map<string, AiModelAggregate>,
  row: AiUsageRow,
): AiModelAggregate {
  const key = row.provider + "\u0000" + row.model;
  let aggregate = aggregates.get(key);
  if (!aggregate) {
    aggregate = {
      provider: row.provider,
      model: row.model,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      estimatedCostUsd: 0,
      providerReportedCostUsd: 0,
    };
    aggregates.set(key, aggregate);
  }
  const inputTokens = toSafeInteger(row.inputTokens);
  const outputTokens = toSafeInteger(row.outputTokens);
  const cachedInputTokens = toSafeInteger(row.cacheReadTokens);
  const price = aiModelPrice(row.provider, row.model);
  aggregate.calls += toSafeInteger(row.calls);
  aggregate.inputTokens += inputTokens;
  aggregate.outputTokens += outputTokens;
  aggregate.cachedInputTokens += cachedInputTokens;
  aggregate.providerReportedCostUsd += toSafeInteger(row.providerCostUsdMicros) / 1_000_000;
  if (price) {
    aggregate.estimatedCostUsd += estimateAiCostUsd(
      { inputTokens, outputTokens, cachedInputTokens },
      price,
    );
  }
  return aggregate;
}

function toAiModel(aggregate: AiModelAggregate): AdminOverviewAiModel {
  return {
    provider: aggregate.provider,
    model: aggregate.model,
    calls: aggregate.calls,
    inputTokens: aggregate.inputTokens,
    outputTokens: aggregate.outputTokens,
    cachedInputTokens: aggregate.cachedInputTokens,
    estimatedCostUsd: aggregate.estimatedCostUsd,
  };
}

export interface AdminOverviewReader {
  load(input: AdminOverviewInput): Promise<AdminOverview>;
}

export function createAdminOverviewReader(): AdminOverviewReader {
  return {
    async load(input) {
      const days = input.days;
      const now = new Date();
      const start = addUtcDays(startOfUtcDay(now), -(days - 1));
      const soon = addUtcDays(now, 7);

      const [
        userTotalsRow,
        activeSessionsRow,
        userDailyRows,
        subscriptionTotalsRow,
        subscriptionStatusRows,
        subscriptionPlanRows,
        invoiceAllTimeRows,
        invoiceRangeRows,
        invoiceDailyRows,
        manualAllTimeRows,
        manualRangeRows,
        manualDailyRows,
        planQuotas,
      ] = await Promise.all([
        db
          .select({
            total: count(),
            admins: sql<number>`count(*) filter (where ${users.role} in ('admin', 'superAdmin'))::int`,
            banned: sql<number>`count(*) filter (where ${users.banned} = true)::int`,
            newInRange: sql<number>`count(*) filter (where ${users.createdAt} >= ${start})::int`,
          })
          .from(users),
        db
          .select({ value: sql<number>`count(distinct ${sessions.userId})::int` })
          .from(sessions)
          .where(and(isNull(sessions.revokedAt), gt(sessions.expiresAt, now))),
        db
          .select({
            date: sql<string>`to_char(date_trunc('day', ${users.createdAt} at time zone 'UTC'), 'YYYY-MM-DD')`,
            count: count(),
          })
          .from(users)
          .where(gte(users.createdAt, start))
          .groupBy(sql`1`)
          .orderBy(sql`1`),
        db
          .select({
            total: count(),
            active: sql<number>`count(*) filter (where ${subscriptions.currentPeriodEnd} > ${now})::int`,
            expiringSoon: sql<number>`count(*) filter (where ${subscriptions.currentPeriodEnd} > ${now} and ${subscriptions.currentPeriodEnd} <= ${soon})::int`,
          })
          .from(subscriptions),
        db
          .select({ status: subscriptions.status, count: count() })
          .from(subscriptions)
          .groupBy(subscriptions.status),
        db
          .select({
            planId: subscriptions.planId,
            planName: plans.name,
            count: count(),
          })
          .from(subscriptions)
          .innerJoin(plans, eq(plans.id, subscriptions.planId))
          .where(gt(subscriptions.currentPeriodEnd, now))
          .groupBy(subscriptions.planId, plans.name)
          .orderBy(sql`count(*) desc`),
        db
          .select({
            currency: sql<string | null>`upper(${invoices.currency})`,
            amountMinor: sql<string>`coalesce(sum(${invoices.amount}), 0)::bigint`,
          })
          .from(invoices)
          .where(eq(invoices.paid, true))
          .groupBy(sql`1`),
        db
          .select({
            currency: sql<string | null>`upper(${invoices.currency})`,
            amountMinor: sql<string>`coalesce(sum(${invoices.amount}), 0)::bigint`,
          })
          .from(invoices)
          .where(and(eq(invoices.paid, true), gte(invoices.createdAt, start)))
          .groupBy(sql`1`),
        db
          .select({
            date: sql<string>`to_char(date_trunc('day', ${invoices.createdAt} at time zone 'UTC'), 'YYYY-MM-DD')`,
            currency: sql<string | null>`upper(${invoices.currency})`,
            amountMinor: sql<string>`coalesce(sum(${invoices.amount}), 0)::bigint`,
          })
          .from(invoices)
          .where(and(eq(invoices.paid, true), gte(invoices.createdAt, start)))
          .groupBy(sql`1`, sql`2`),
        db
          .select({
            currency: manualPayments.currency,
            amountMinor: sql<string>`coalesce(sum(${manualPayments.amountMinor}), 0)::bigint`,
          })
          .from(manualPayments)
          .where(eq(manualPayments.status, "approved"))
          .groupBy(manualPayments.currency),
        db
          .select({
            currency: manualPayments.currency,
            amountMinor: sql<string>`coalesce(sum(${manualPayments.amountMinor}), 0)::bigint`,
          })
          .from(manualPayments)
          .where(and(eq(manualPayments.status, "approved"), gte(manualPayments.reviewedAt, start)))
          .groupBy(manualPayments.currency),
        db
          .select({
            date: sql<string>`to_char(date_trunc('day', coalesce(${manualPayments.reviewedAt}, ${manualPayments.createdAt}) at time zone 'UTC'), 'YYYY-MM-DD')`,
            currency: manualPayments.currency,
            amountMinor: sql<string>`coalesce(sum(${manualPayments.amountMinor}), 0)::bigint`,
          })
          .from(manualPayments)
          .where(and(eq(manualPayments.status, "approved"), gte(manualPayments.reviewedAt, start)))
          .groupBy(sql`1`, manualPayments.currency),
        loadPlanQuotas(now),
      ]);

      let aiRows: AiUsageRow[] = [];
      let aiDailyRows: AiUsageRow[] = [];
      let aiUserRows: AiUsageRow[] = [];
      try {
        [aiRows, aiDailyRows, aiUserRows] = await Promise.all([
          db
            .select({
              provider: agentAiUsage.provider,
              model: agentAiUsage.model,
              calls: count(),
              inputTokens: sql<string>`coalesce(sum(${agentAiUsage.inputTokens}), 0)::bigint`,
              outputTokens: sql<string>`coalesce(sum(${agentAiUsage.outputTokens}), 0)::bigint`,
              cacheReadTokens: sql<string>`coalesce(sum(${agentAiUsage.cacheReadTokens}), 0)::bigint`,
              providerCostUsdMicros: sql<string>`coalesce(sum(${agentAiUsage.providerCostUsdMicros}), 0)::bigint`,
            })
            .from(agentAiUsage)
            .where(gte(agentAiUsage.occurredAt, start))
            .groupBy(agentAiUsage.provider, agentAiUsage.model),
          db
            .select({
              date: sql<string>`to_char(date_trunc('day', ${agentAiUsage.occurredAt} at time zone 'UTC'), 'YYYY-MM-DD')`,
              provider: agentAiUsage.provider,
              model: agentAiUsage.model,
              calls: count(),
              inputTokens: sql<string>`coalesce(sum(${agentAiUsage.inputTokens}), 0)::bigint`,
              outputTokens: sql<string>`coalesce(sum(${agentAiUsage.outputTokens}), 0)::bigint`,
              cacheReadTokens: sql<string>`coalesce(sum(${agentAiUsage.cacheReadTokens}), 0)::bigint`,
              providerCostUsdMicros: sql<string>`coalesce(sum(${agentAiUsage.providerCostUsdMicros}), 0)::bigint`,
            })
            .from(agentAiUsage)
            .where(gte(agentAiUsage.occurredAt, start))
            .groupBy(sql`1`, agentAiUsage.provider, agentAiUsage.model),
          db
            .select({
              userId: agentAiUsage.userId,
              name: users.name,
              email: users.email,
              provider: agentAiUsage.provider,
              model: agentAiUsage.model,
              calls: count(),
              inputTokens: sql<string>`coalesce(sum(${agentAiUsage.inputTokens}), 0)::bigint`,
              outputTokens: sql<string>`coalesce(sum(${agentAiUsage.outputTokens}), 0)::bigint`,
              cacheReadTokens: sql<string>`coalesce(sum(${agentAiUsage.cacheReadTokens}), 0)::bigint`,
              providerCostUsdMicros: sql<string>`coalesce(sum(${agentAiUsage.providerCostUsdMicros}), 0)::bigint`,
            })
            .from(agentAiUsage)
            .leftJoin(users, eq(users.id, agentAiUsage.userId))
            .where(gte(agentAiUsage.occurredAt, start))
            .groupBy(
              agentAiUsage.userId,
              users.name,
              users.email,
              agentAiUsage.provider,
              agentAiUsage.model,
            ),
        ]);
      } catch (error) {
        // A database that predates the usage migration must not take the whole
        // dashboard down; the AI section renders as an empty, zeroed panel.
        if (!isMissingUsageTable(error)) throw error;
      }

      const models = new Map<string, AiModelAggregate>();
      for (const row of aiRows) addToModelAggregate(models, row);
      const byModel = [...models.values()]
        .map(toAiModel)
        .sort((left, right) => right.calls - left.calls);

      const aiDays = new Map<string, MutableAiDay>();
      for (const key of dayKeys(days, now)) {
        aiDays.set(key, {
          date: key,
          calls: 0,
          inputTokens: 0,
          outputTokens: 0,
          estimatedCostUsd: 0,
        });
      }
      for (const row of aiDailyRows) {
        const date = row.date ?? "";
        const day = aiDays.get(date);
        if (!day) continue;
        const inputTokens = toSafeInteger(row.inputTokens);
        const outputTokens = toSafeInteger(row.outputTokens);
        const cachedInputTokens = toSafeInteger(row.cacheReadTokens);
        const price = aiModelPrice(row.provider, row.model);
        day.calls += toSafeInteger(row.calls);
        day.inputTokens += inputTokens;
        day.outputTokens += outputTokens;
        if (price) {
          day.estimatedCostUsd += estimateAiCostUsd(
            { inputTokens, outputTokens, cachedInputTokens },
            price,
          );
        }
      }

      const aiUsers = new Map<string, AdminOverviewAiUser>();
      for (const row of aiUserRows) {
        const key = row.userId ?? "anonymous";
        const inputTokens = toSafeInteger(row.inputTokens);
        const outputTokens = toSafeInteger(row.outputTokens);
        const cachedInputTokens = toSafeInteger(row.cacheReadTokens);
        const price = aiModelPrice(row.provider, row.model);
        const estimated = price
          ? estimateAiCostUsd({ inputTokens, outputTokens, cachedInputTokens }, price)
          : 0;
        const current = aiUsers.get(key);
        aiUsers.set(key, {
          userId: row.userId ?? null,
          name: row.name ?? current?.name ?? null,
          email: row.email ?? current?.email ?? null,
          calls: (current?.calls ?? 0) + toSafeInteger(row.calls),
          totalTokens: (current?.totalTokens ?? 0) + inputTokens + outputTokens,
          estimatedCostUsd: (current?.estimatedCostUsd ?? 0) + estimated,
        });
      }
      const topUsers = [...aiUsers.values()]
        .sort((left, right) => right.totalTokens - left.totalTokens)
        .slice(0, 5);

      const aiCalls = byModel.reduce((total, model) => total + model.calls, 0);
      const aiInput = byModel.reduce((total, model) => total + model.inputTokens, 0);
      const aiOutput = byModel.reduce((total, model) => total + model.outputTokens, 0);
      const aiCached = byModel.reduce((total, model) => total + model.cachedInputTokens, 0);
      const aiEstimated = byModel.reduce((total, model) => total + model.estimatedCostUsd, 0);
      const providerReported = [...models.values()].reduce(
        (total, model) => total + model.providerReportedCostUsd,
        0,
      );

      const subscriptionStatus: AdminOverviewStatusCount[] = subscriptionStatusRows
        .map((row) => ({ status: row.status, count: toSafeInteger(row.count) }))
        .sort((left, right) => right.count - left.count);
      const subscriptionPlans: AdminOverviewPlanCount[] = subscriptionPlanRows.map((row) => ({
        planId: row.planId,
        planName: row.planName,
        count: toSafeInteger(row.count),
      }));

      return {
        generatedAt: now.toISOString(),
        days,
        users: {
          total: toSafeInteger(userTotalsRow[0]?.total),
          admins: toSafeInteger(userTotalsRow[0]?.admins),
          banned: toSafeInteger(userTotalsRow[0]?.banned),
          newInRange: toSafeInteger(userTotalsRow[0]?.newInRange),
          activeSessions: toSafeInteger(activeSessionsRow[0]?.value),
          daily: fillCountSeries(days, now, userDailyRows),
        },
        subscriptions: {
          total: toSafeInteger(subscriptionTotalsRow[0]?.total),
          active: toSafeInteger(subscriptionTotalsRow[0]?.active),
          expiringSoon: toSafeInteger(subscriptionTotalsRow[0]?.expiringSoon),
          byStatus: subscriptionStatus,
          byPlan: subscriptionPlans,
          quota: planQuotas,
        },
        revenue: {
          allTime: mergeCurrencyTotals([...invoiceAllTimeRows, ...manualAllTimeRows]),
          inRange: mergeCurrencyTotals([...invoiceRangeRows, ...manualRangeRows]),
          daily: mergeRevenueDays([...invoiceDailyRows, ...manualDailyRows]),
        },
        ai: {
          calls: aiCalls,
          inputTokens: aiInput,
          outputTokens: aiOutput,
          cachedInputTokens: aiCached,
          estimatedCostUsd: aiEstimated,
          providerReportedCostUsd: providerReported,
          byModel,
          daily: [...aiDays.values()],
          topUsers,
        },
      };
    },
  };
}
