import type {
  AdminOverview,
  AdminOverviewAiModel,
  AdminOverviewAiUser,
  AdminOverviewCurrencyTotal,
  AdminOverviewDays,
  AdminOverviewPlanCount,
  AdminOverviewStatusCount,
} from "@repo/contracts";
import { formatBillingPriceAmount } from "@/lib/billing-money";

/**
 * Pure shaping and formatting for the administrator overview.
 *
 * The server returns gap-filled, currency-separated series; this module only
 * turns them into chart rows and display strings. It owns no React state and
 * performs no I/O, so both the tiles and the charts read the same numbers.
 */

export const OVERVIEW_RANGES: readonly AdminOverviewDays[] = [7, 30, 90];

export const CHART_COLORS: readonly string[] = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

export interface DashboardCountPoint {
  readonly date: string;
  readonly label: string;
  readonly count: number;
}

export interface DashboardRevenuePoint {
  readonly date: string;
  readonly label: string;
  readonly amountMinor: number;
}

/** One currency's daily revenue. Currencies are never summed together. */
export interface DashboardRevenueSeries {
  readonly currency: string;
  readonly points: readonly DashboardRevenuePoint[];
}

export interface DashboardAiPoint {
  readonly date: string;
  readonly label: string;
  readonly calls: number;
  readonly tokens: number;
  readonly cost: number;
}

export interface DashboardPlanPoint {
  readonly planId: string;
  readonly planName: string;
  readonly count: number;
}

export interface DashboardStatusPoint {
  readonly status: string;
  readonly count: number;
  readonly share: number;
}

function safeLocale(locale: string): string {
  return locale === "en" || locale === "fr" || locale === "ar" ? locale : "en";
}

/**
 * Intl formatters are expensive to construct and these functions run once per
 * data point per render. The keys are closed sets (a locale plus one fixed
 * option set), so the cache stays tiny.
 */
const numberFormatters = new Map<string, Intl.NumberFormat>();
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function cachedNumberFormat(
  locale: string,
  key: string,
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const id = key + ":" + locale;
  let formatter = numberFormatters.get(id);
  if (!formatter) {
    formatter = new Intl.NumberFormat(safeLocale(locale), options);
    numberFormatters.set(id, formatter);
  }
  return formatter;
}

function cachedDateFormat(
  locale: string,
  key: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const id = key + ":" + locale;
  let formatter = dateFormatters.get(id);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(safeLocale(locale), options);
    dateFormatters.set(id, formatter);
  }
  return formatter;
}

export function compactNumber(value: number, locale: string): string {
  try {
    return cachedNumberFormat(locale, "compact", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  } catch {
    return String(value);
  }
}

export function exactNumber(value: number, locale: string): string {
  try {
    return cachedNumberFormat(locale, "exact").format(value);
  } catch {
    return String(value);
  }
}

export function usdAmount(amount: number, locale: string): string {
  const digits = amount > 0 && amount < 1 ? 4 : 2;
  try {
    return cachedNumberFormat(locale, "usd-" + digits, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return "$" + amount.toFixed(digits);
  }
}

export function currencyTotalLabel(total: AdminOverviewCurrencyTotal, locale: string): string {
  return formatBillingPriceAmount(total.amountMinor, total.currency, safeLocale(locale));
}

export function revenueAmountLabel(amountMinor: number, currency: string, locale: string): string {
  return formatBillingPriceAmount(amountMinor, currency, safeLocale(locale));
}

export function dayLabel(date: string, locale: string): string {
  const parsed = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(parsed.getTime())) return date;
  try {
    return cachedDateFormat(locale, "day", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    }).format(parsed);
  } catch {
    return date;
  }
}

export function timeLabel(iso: string, locale: string): string {
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return "";
  try {
    return cachedDateFormat(locale, "time", {
      hour: "numeric",
      minute: "numeric",
    }).format(parsed);
  } catch {
    return "";
  }
}

export function buildUserSeries(overview: AdminOverview, locale: string): DashboardCountPoint[] {
  return overview.users.daily.map((point) => ({
    date: point.date,
    label: dayLabel(point.date, locale),
    count: point.count,
  }));
}

/**
 * Keep each currency in its own series.
 *
 * USD and DZD are not interchangeable, and stacking them would draw a bar whose
 * height means nothing. A caller renders one chart per currency instead.
 */
export function buildRevenueSeries(
  overview: AdminOverview,
  locale: string,
): DashboardRevenueSeries[] {
  const byCurrency = new Map<string, Map<string, number>>();
  for (const row of overview.revenue.daily) {
    const bucket = byCurrency.get(row.currency) ?? new Map<string, number>();
    bucket.set(row.date, (bucket.get(row.date) ?? 0) + row.amountMinor);
    byCurrency.set(row.currency, bucket);
  }
  return [...byCurrency.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([currency, buckets]) => ({
      currency,
      points: [...buckets.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([date, amountMinor]) => ({
          date,
          label: dayLabel(date, locale),
          amountMinor,
        })),
    }));
}

export interface RevenueKpi {
  readonly primary: AdminOverviewCurrencyTotal | null;
  readonly secondary: readonly AdminOverviewCurrencyTotal[];
  readonly allTime: AdminOverviewCurrencyTotal | null;
}

/**
 * Select the Revenue KPI totals once for both surfaces.
 *
 * The server already sorts each currency total, so the first in-range total is
 * the primary value. Every other in-range currency is shown beside it, and the
 * all-time total is the hint only when there is no second in-range currency to
 * show.
 */
export function revenueKpi(revenue: AdminOverview["revenue"]): RevenueKpi {
  const [primary = null, ...secondary] = revenue.inRange;
  return {
    primary,
    secondary,
    allTime: secondary.length === 0 ? (revenue.allTime[0] ?? null) : null,
  };
}

export function buildAiSeries(overview: AdminOverview, locale: string): DashboardAiPoint[] {
  return overview.ai.daily.map((point) => ({
    date: point.date,
    label: dayLabel(point.date, locale),
    calls: point.calls,
    tokens: point.inputTokens + point.outputTokens,
    cost: point.estimatedCostUsd,
  }));
}

export function buildPlanSeries(overview: AdminOverview): DashboardPlanPoint[] {
  return overview.subscriptions.byPlan.map((plan) => ({
    planId: plan.planId,
    planName: planLabel(plan),
    count: plan.count,
  }));
}

export function buildStatusSeries(
  overview: AdminOverview,
  translate: (status: string) => string,
): DashboardStatusPoint[] {
  const total = overview.subscriptions.byStatus.reduce((sum, row) => sum + row.count, 0);
  return overview.subscriptions.byStatus.map((row: AdminOverviewStatusCount) => ({
    status: translate(row.status),
    count: row.count,
    share: total > 0 ? row.count / total : 0,
  }));
}

export function shareLabel(share: number, locale: string): string {
  try {
    return cachedNumberFormat(locale, "percent", {
      style: "percent",
      maximumFractionDigits: 0,
    }).format(share);
  } catch {
    return Math.round(share * 100) + "%";
  }
}

/** Model label for a provider/model pair, e.g. "Groq · gpt-oss-120b". */
export function modelLabel(model: Pick<AdminOverviewAiModel, "provider" | "model">): string {
  return model.provider + " · " + model.model;
}

/** Display name for an AI consumer; anonymous usage has no account. */
export function aiUserLabel(user: AdminOverviewAiUser, anonymousLabel: string): string {
  return user.name?.trim() || user.email?.trim() || anonymousLabel;
}

/**
 * Chart label for a plan.
 *
 * The register may hold an empty name for a custom plan; the id is the only
 * identifier guaranteed to exist, so an absent or blank name falls back to it.
 */
export function planLabel(
  plan: Pick<AdminOverviewPlanCount, "planId"> & { readonly planName?: string | null },
): string {
  const name = plan.planName?.trim();
  return name ? name : plan.planId;
}

/** A bar's width as a percentage of the largest value in its series. */
export function relativeWidth(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.max(0, Math.min(100, (value / max) * 100));
}

/** Share of a quota window already spent, clamped to a renderable percentage. */
export function quotaShare(used: number, limit: number | null): number {
  if (limit === null) return 0;
  if (!Number.isFinite(used) || used <= 0) return 0;
  if (!Number.isFinite(limit) || limit <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
}

/** The role as the session reports it, normalized for display. */
export function dashboardRole(role: unknown): string {
  return typeof role === "string" && role.trim() ? role : "user";
}

export type DashboardRoleLabelKey = "identity.roleUser" | "identity.roleAdmin";

/**
 * The shared administrator vocabulary, kept local so presentation code does
 * not import the auth server layer. A super administrator reads as an
 * administrator here exactly as on mobile.
 */
export function isDashboardAdminRole(role: unknown): boolean {
  const value = dashboardRole(role);
  return value === "admin" || value === "superAdmin";
}

/**
 * Translation key for the role badge, or null for a role the catalog does not
 * name.
 */
export function dashboardRoleLabelKey(role: unknown): DashboardRoleLabelKey | null {
  const value = dashboardRole(role);
  if (value === "user") return "identity.roleUser";
  if (isDashboardAdminRole(value)) return "identity.roleAdmin";
  return null;
}

export type OverviewFailure = "none" | "blocking" | "refresh";

/**
 * A failed first load blocks the section; a failed refetch over cached data does
 * not, so the charts stay visible and the failure is announced beside them.
 */
export function overviewFailureState(input: {
  readonly isError: boolean;
  readonly hasOverview: boolean;
}): OverviewFailure {
  if (!input.isError) return "none";
  return input.hasOverview ? "refresh" : "blocking";
}

export interface OverviewRefreshState {
  /** A refetch over existing data: the panels stay, a small spinner shows. */
  readonly refreshing: boolean;
  /** False while any request is in flight, so a second refresh cannot start. */
  readonly canRefresh: boolean;
}

/**
 * Keep the manual refresh and the first load distinct.
 *
 * The first load is owned by the skeleton, not by the refresh control, and a
 * request already in flight must not be restarted by another click.
 */
export function overviewRefreshState(input: {
  readonly isFetching: boolean;
  readonly isPending: boolean;
}): OverviewRefreshState {
  return {
    refreshing: input.isFetching && !input.isPending,
    canRefresh: !input.isFetching,
  };
}

export type DashboardErrorKind =
  | "unauthorized"
  | "forbidden"
  | "rate_limited"
  | "unavailable"
  | "failed";

/**
 * Classify an overview HTTP status into the action the dashboard can offer.
 *
 * The status is the only trusted signal: the route's body is English prose and
 * is never shown. A 401 needs a new sign-in, a 403 is not fixed by retrying,
 * 429/503 are retryable, and everything else keeps the generic retry.
 */
export function dashboardErrorKind(status: number | null): DashboardErrorKind {
  switch (status) {
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 429:
      return "rate_limited";
    case 503:
      return "unavailable";
    default:
      return "failed";
  }
}
