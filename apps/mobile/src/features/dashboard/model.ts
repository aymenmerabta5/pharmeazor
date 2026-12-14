import type { AdminOverview, AdminOverviewCurrencyTotal } from "@repo/contracts";

/** Two-letter monogram from a display name, falling back to the email. */
export function dashboardInitials(name: unknown, email: unknown): string {
  const source =
    (typeof name === "string" && name.trim()) || (typeof email === "string" ? email : "U");
  const parts = source.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? "U";
  const last = parts[parts.length - 1] ?? first;
  return (parts.length > 1 ? first.charAt(0) + last.charAt(0) : first.slice(0, 2)).toUpperCase();
}

export function authUserRole(value: unknown): string {
  if (typeof value !== "object" || value === null) return "user";
  const role = Reflect.get(value, "role");
  return typeof role === "string" ? role : "user";
}

export function isAdminUser(value: unknown): boolean {
  const role = authUserRole(value);
  return role === "admin" || role === "superAdmin";
}

function safeLocale(locale: string): string {
  return locale === "en" || locale === "fr" || locale === "ar" ? locale : "en";
}

export function compactNumber(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(safeLocale(locale), {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(value);
  } catch {
    return String(value);
  }
}

export function exactNumber(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(safeLocale(locale)).format(value);
  } catch {
    return String(value);
  }
}

/** Share of a quota window already spent, clamped to a renderable percentage. */
export function quotaPercent(used: number, limit: number | null): number {
  if (limit === null) return 0;
  if (!Number.isFinite(used) || used <= 0) return 0;
  if (!Number.isFinite(limit) || limit <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
}

export function usdAmount(amount: number, locale: string): string {
  const digits = amount > 0 && amount < 1 ? 4 : 2;
  try {
    return new Intl.NumberFormat(safeLocale(locale), {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(amount);
  } catch {
    return "$" + amount.toFixed(digits);
  }
}

/** The overview's revenue currencies (USD, DZD) both use two minor digits. */
export function currencyAmountLabel(amountMinor: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(safeLocale(locale), {
      style: "currency",
      currency: currency.toUpperCase(),
      currencyDisplay: "code",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amountMinor / 100);
  } catch {
    return currency + " " + (amountMinor / 100).toFixed(2);
  }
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

export function dayLabel(date: string, locale: string): string {
  const parsed = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(parsed.getTime())) return date;
  try {
    return new Intl.DateTimeFormat(safeLocale(locale), {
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
    return new Intl.DateTimeFormat(safeLocale(locale), {
      hour: "numeric",
      minute: "numeric",
    }).format(parsed);
  } catch {
    return "";
  }
}

export interface DatedValue {
  readonly date: string;
  readonly label: string;
  readonly value: number;
}

/**
 * Collapse a long daily series into a readable number of bars.
 *
 * A 90-day period cannot render 90 bars on a phone, so contiguous days are
 * summed into at most `maxBuckets` groups. Summing (not sampling) keeps the
 * total honest.
 */
export function bucketSeries(points: readonly DatedValue[], maxBuckets = 14): DatedValue[] {
  if (points.length <= maxBuckets) return [...points];
  const size = Math.ceil(points.length / maxBuckets);
  const buckets: DatedValue[] = [];
  for (let index = 0; index < points.length; index += size) {
    const slice = points.slice(index, index + size);
    const first = slice[0];
    const last = slice[slice.length - 1];
    if (!first || !last) continue;
    buckets.push({
      date: first.date,
      label: first.date === last.date ? first.label : first.label + " – " + last.label,
      value: slice.reduce((total, point) => total + point.value, 0),
    });
  }
  return buckets;
}

/** A bar's height as a percentage of the largest value in its series. */
export function relativeHeight(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.max(0, Math.min(100, (value / max) * 100));
}

export function modelLabel(model: { provider: string; model: string }): string {
  return model.provider + " · " + model.model;
}

/**
 * Chart label for a plan: the name when it carries text, otherwise the id.
 * A whitespace-only name is treated as missing, matching the web dashboard.
 */
export function planLabel(plan: {
  readonly planId: string;
  readonly planName?: string | null;
}): string {
  const name = plan.planName?.trim();
  return name ? name : plan.planId;
}

export type DashboardIdentityState = "loading" | "error" | "unauthenticated" | "authenticated";

/**
 * Tell a failed session request apart from a signed-out visitor.
 *
 * A network or server failure leaves no user and no pending request, exactly
 * like a signed-out visitor; the error is what separates them, and it decides
 * whether the screen offers a retry or a sign-in link.
 */
export function dashboardIdentityState(input: {
  readonly user: unknown;
  readonly isPending: boolean;
  readonly error: unknown;
}): DashboardIdentityState {
  if (input.isPending) return "loading";
  if (input.user) return "authenticated";
  return input.error ? "error" : "unauthenticated";
}

export type OverviewFailure = "none" | "blocking" | "refresh";

/**
 * A failed first load blocks the section; a failed refetch over cached data does
 * not, so the panels stay visible and the failure is announced beside them.
 */
export function overviewFailureState(input: {
  readonly isError: boolean;
  readonly hasOverview: boolean;
}): OverviewFailure {
  if (!input.isError) return "none";
  return input.hasOverview ? "refresh" : "blocking";
}

export interface OverviewRefreshState {
  /** A refetch over existing data: the panels stay, the native spinner shows. */
  readonly refreshing: boolean;
  /** False while any request is in flight, so a second refresh cannot start. */
  readonly canRefresh: boolean;
}

/**
 * Keep pull-to-refresh and the first load distinct.
 *
 * The first load is owned by the loading indicator, not by the refresh control,
 * and a request already in flight must not be restarted by another pull.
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
