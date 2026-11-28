/**
 * Wire contract for the administrator overview.
 *
 * The dashboard renders these values and the mobile app receives the same
 * shape through oRPC, so the DTO lives outside `server-only` services. Every
 * amount is in minor units and every series is already gap-filled, which keeps
 * both clients from re-implementing date or currency arithmetic.
 */

export const ADMIN_OVERVIEW_DAYS = [7, 30, 90] as const;
export type AdminOverviewDays = (typeof ADMIN_OVERVIEW_DAYS)[number];

export interface AdminOverviewInput {
  readonly days: AdminOverviewDays;
}

export interface AdminOverviewCountPoint {
  readonly date: string;
  readonly count: number;
}

export interface AdminOverviewCurrencyTotal {
  readonly currency: string;
  readonly amountMinor: number;
}

export interface AdminOverviewRevenueDay {
  readonly date: string;
  readonly currency: string;
  readonly amountMinor: number;
}

export interface AdminOverviewStatusCount {
  readonly status: string;
  readonly count: number;
}

export interface AdminOverviewPlanCount {
  readonly planId: string;
  readonly planName: string;
  readonly count: number;
}

import type { AgentQuotaWindowUsage } from "./agent-quota";

/** One plan's assistant quota, with the usage of its active subscribers. */
export interface AdminOverviewPlanQuota {
  readonly planId: string;
  readonly planName: string;
  readonly subscribers: number;
  readonly windows: readonly AgentQuotaWindowUsage[];
}

export interface AdminOverviewAiModel {
  readonly provider: string;
  readonly model: string;
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly estimatedCostUsd: number;
}

export interface AdminOverviewAiDay {
  readonly date: string;
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly estimatedCostUsd: number;
}

export interface AdminOverviewAiUser {
  readonly userId: string | null;
  readonly name: string | null;
  readonly email: string | null;
  readonly calls: number;
  readonly totalTokens: number;
  readonly estimatedCostUsd: number;
}

export interface AdminOverview {
  readonly generatedAt: string;
  readonly days: AdminOverviewDays;
  readonly users: {
    readonly total: number;
    readonly admins: number;
    readonly banned: number;
    readonly newInRange: number;
    readonly activeSessions: number;
    readonly daily: readonly AdminOverviewCountPoint[];
  };
  readonly subscriptions: {
    readonly total: number;
    readonly active: number;
    readonly expiringSoon: number;
    readonly byStatus: readonly AdminOverviewStatusCount[];
    readonly byPlan: readonly AdminOverviewPlanCount[];
    readonly quota: readonly AdminOverviewPlanQuota[];
  };
  readonly revenue: {
    readonly allTime: readonly AdminOverviewCurrencyTotal[];
    readonly inRange: readonly AdminOverviewCurrencyTotal[];
    readonly daily: readonly AdminOverviewRevenueDay[];
  };
  readonly ai: {
    readonly calls: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cachedInputTokens: number;
    readonly estimatedCostUsd: number;
    readonly providerReportedCostUsd: number;
    readonly byModel: readonly AdminOverviewAiModel[];
    readonly daily: readonly AdminOverviewAiDay[];
    readonly topUsers: readonly AdminOverviewAiUser[];
  };
}
