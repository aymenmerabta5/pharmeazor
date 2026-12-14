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

import { z } from "zod";

import { AGENT_QUOTA_WINDOWS, type AgentQuotaWindowUsage } from "./agent-quota";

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

const adminOverviewCountPointSchema = z.object({
  date: z.string(),
  count: z.number(),
});

const adminOverviewCurrencyTotalSchema = z.object({
  currency: z.string(),
  amountMinor: z.number(),
});

const adminOverviewRevenueDaySchema = z.object({
  date: z.string(),
  currency: z.string(),
  amountMinor: z.number(),
});

const adminOverviewStatusCountSchema = z.object({
  status: z.string(),
  count: z.number(),
});

const adminOverviewPlanCountSchema = z.object({
  planId: z.string(),
  planName: z.string(),
  count: z.number(),
});

const adminOverviewPlanQuotaSchema = z.object({
  planId: z.string(),
  planName: z.string(),
  subscribers: z.number(),
  windows: z.array(
    z.object({
      window: z.enum(AGENT_QUOTA_WINDOWS),
      tokenLimit: z.number().nullable(),
      tokensUsed: z.number(),
      callsUsed: z.number(),
    }),
  ),
});

const adminOverviewAiModelSchema = z.object({
  provider: z.string(),
  model: z.string(),
  calls: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  cachedInputTokens: z.number(),
  estimatedCostUsd: z.number(),
});

const adminOverviewAiDaySchema = z.object({
  date: z.string(),
  calls: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  estimatedCostUsd: z.number(),
});

const adminOverviewAiUserSchema = z.object({
  userId: z.string().nullable(),
  name: z.string().nullable(),
  email: z.string().nullable(),
  calls: z.number(),
  totalTokens: z.number(),
  estimatedCostUsd: z.number(),
});

/**
 * Runtime twin of `AdminOverview` for the untrusted HTTP response.
 *
 * Unknown keys are stripped, not rejected, so a server field added later does
 * not break an older client. Every field the dashboard reads is required:
 * a partial payload must fail here instead of crashing a chart.
 */
export const adminOverviewSchema = z.object({
  generatedAt: z.string(),
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  users: z.object({
    total: z.number(),
    admins: z.number(),
    banned: z.number(),
    newInRange: z.number(),
    activeSessions: z.number(),
    daily: z.array(adminOverviewCountPointSchema),
  }),
  subscriptions: z.object({
    total: z.number(),
    active: z.number(),
    expiringSoon: z.number(),
    byStatus: z.array(adminOverviewStatusCountSchema),
    byPlan: z.array(adminOverviewPlanCountSchema),
    quota: z.array(adminOverviewPlanQuotaSchema),
  }),
  revenue: z.object({
    allTime: z.array(adminOverviewCurrencyTotalSchema),
    inRange: z.array(adminOverviewCurrencyTotalSchema),
    daily: z.array(adminOverviewRevenueDaySchema),
  }),
  ai: z.object({
    calls: z.number(),
    inputTokens: z.number(),
    outputTokens: z.number(),
    cachedInputTokens: z.number(),
    estimatedCostUsd: z.number(),
    providerReportedCostUsd: z.number(),
    byModel: z.array(adminOverviewAiModelSchema),
    daily: z.array(adminOverviewAiDaySchema),
    topUsers: z.array(adminOverviewAiUserSchema),
  }),
});

/** Invalid overview payload; the dashboard's error/retry surface handles it. */
export class AdminOverviewPayloadError extends Error {
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super("The administrator overview payload is invalid.");
    this.name = "AdminOverviewPayloadError";
    this.issues = issues;
  }
}

/**
 * Validate an overview response before it reaches the dashboard.
 *
 * The return annotation keeps the schema honest against `AdminOverview`: if the
 * interface gains a required field that the schema does not validate, this
 * function stops compiling.
 */
export function parseAdminOverview(value: unknown): AdminOverview {
  const parsed = adminOverviewSchema.safeParse(value);
  if (!parsed.success) {
    throw new AdminOverviewPayloadError(
      parsed.error.issues.slice(0, 8).map((issue) => {
        const path = issue.path.length > 0 ? issue.path.join(".") : "<root>";
        return `${path}: ${issue.message}`;
      }),
    );
  }
  return parsed.data;
}
