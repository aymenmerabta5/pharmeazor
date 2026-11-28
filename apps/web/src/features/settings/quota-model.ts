import {
  AGENT_QUOTA_WINDOWS,
  type AgentQuotaSnapshot,
  type AgentQuotaWindow,
  type AgentQuotaWindowUsage,
} from "@repo/contracts";

/**
 * Pure shaping and formatting for the account's assistant quota.
 *
 * The server returns measured tokens per rolling window; this module turns them
 * into display rows. It owns no React state and performs no I/O, so the settings
 * card and the administrator panel read the same numbers.
 */

export interface QuotaWindowRow {
  readonly window: AgentQuotaWindow;
  readonly label: string;
  readonly used: string;
  /** `null` when the window is not capped for this account. */
  readonly limit: string | null;
  readonly percent: number;
  readonly exhausted: boolean;
  readonly calls: string;
}

function safeLocale(locale: string): string {
  return locale === "en" || locale === "fr" || locale === "ar" ? locale : "en";
}

export function quotaNumber(value: number, locale: string): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  try {
    return new Intl.NumberFormat(safeLocale(locale), {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(safe);
  } catch {
    return String(safe);
  }
}

/** Share of the window already spent, clamped to a renderable percentage. */
export function quotaPercent(used: number, limit: number | null): number {
  if (limit === null) return 0;
  if (!Number.isFinite(used) || used <= 0) return 0;
  if (!Number.isFinite(limit) || limit <= 0) return 100;
  return Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
}

export function quotaRows(
  windows: readonly AgentQuotaWindowUsage[],
  labels: Readonly<Record<AgentQuotaWindow, string>>,
  callsLabel: (count: number) => string,
  locale: string,
): QuotaWindowRow[] {
  const byWindow = new Map(windows.map((entry) => [entry.window, entry]));
  return AGENT_QUOTA_WINDOWS.map((window) => {
    const entry = byWindow.get(window);
    const tokensUsed = entry?.tokensUsed ?? 0;
    const tokenLimit = entry?.tokenLimit ?? null;
    const calls = entry?.callsUsed ?? 0;
    return {
      window,
      label: labels[window],
      used: quotaNumber(tokensUsed, locale),
      limit: tokenLimit === null ? null : quotaNumber(tokenLimit, locale),
      percent: quotaPercent(tokensUsed, tokenLimit),
      exhausted: tokenLimit !== null && tokensUsed >= tokenLimit,
      calls: callsLabel(calls),
    };
  });
}

/** Plan and usage in one shape both the settings card and the admin panel render. */
export function quotaSummary(snapshot: AgentQuotaSnapshot): {
  readonly planLabel: string | null;
  readonly unlimited: boolean;
} {
  return {
    planLabel: snapshot.planName ?? snapshot.planId,
    unlimited: snapshot.unlimited,
  };
}
