import { describe, expect, test } from "bun:test";

import { AdminOverviewPayloadError, parseAdminOverview, type AdminOverview } from "@repo/contracts";
import {
  buildAiSeries,
  buildPlanSeries,
  buildRevenueSeries,
  buildStatusSeries,
  buildUserSeries,
  compactNumber,
  dashboardRole,
  dashboardRoleLabelKey,
  dashboardErrorKind,
  dayLabel,
  exactNumber,
  overviewFailureState,
  overviewRefreshState,
  planLabel,
  quotaShare,
  relativeWidth,
  revenueKpi,
  shareLabel,
  timeLabel,
  usdAmount,
} from "../src/features/dashboard/model";

const LOCALES = ["en", "fr", "ar"] as const;

/** A complete overview with empty series, so each test overrides only its area. */
function overview(overrides: Partial<AdminOverview> = {}): AdminOverview {
  return {
    generatedAt: "2026-12-09T10:00:00.000Z",
    days: 30,
    users: { total: 3, admins: 1, banned: 0, newInRange: 2, activeSessions: 2, daily: [] },
    subscriptions: { total: 1, active: 1, expiringSoon: 0, byStatus: [], byPlan: [], quota: [] },
    revenue: { allTime: [], inRange: [], daily: [] },
    ai: {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      estimatedCostUsd: 0,
      providerReportedCostUsd: 0,
      byModel: [],
      daily: [],
      topUsers: [],
    },
    ...overrides,
  };
}

describe("dashboard role vocabulary", () => {
  test("maps every shared administrator role to the same badge", () => {
    expect(dashboardRoleLabelKey("admin")).toBe("identity.roleAdmin");
    expect(dashboardRoleLabelKey("superAdmin")).toBe("identity.roleAdmin");
    expect(dashboardRoleLabelKey("user")).toBe("identity.roleUser");
  });

  test("normalizes a missing role and keeps an unknown one visible", () => {
    expect(dashboardRole(undefined)).toBe("user");
    expect(dashboardRoleLabelKey(undefined)).toBe("identity.roleUser");
    expect(dashboardRoleLabelKey("auditor")).toBeNull();
    expect(dashboardRoleLabelKey("")).toBe("identity.roleUser");
  });
});

describe("overview failure state", () => {
  test("keeps a failed refresh non-blocking while cached data exists", () => {
    expect(overviewFailureState({ isError: false, hasOverview: false })).toBe("none");
    expect(overviewFailureState({ isError: false, hasOverview: true })).toBe("none");
    expect(overviewFailureState({ isError: true, hasOverview: false })).toBe("blocking");
    expect(overviewFailureState({ isError: true, hasOverview: true })).toBe("refresh");
  });
});

describe("overview refresh state", () => {
  test("distinguishes the first load from an in-place refresh", () => {
    expect(overviewRefreshState({ isFetching: false, isPending: false })).toEqual({
      refreshing: false,
      canRefresh: true,
    });
    expect(overviewRefreshState({ isFetching: true, isPending: true })).toEqual({
      refreshing: false,
      canRefresh: false,
    });
    expect(overviewRefreshState({ isFetching: true, isPending: false })).toEqual({
      refreshing: true,
      canRefresh: false,
    });
  });
});

describe("dashboard error kinds", () => {
  test("classifies each HTTP status into the dashboard's action", () => {
    expect(dashboardErrorKind(401)).toBe("unauthorized");
    expect(dashboardErrorKind(403)).toBe("forbidden");
    expect(dashboardErrorKind(429)).toBe("rate_limited");
    expect(dashboardErrorKind(503)).toBe("unavailable");
    expect(dashboardErrorKind(500)).toBe("failed");
    expect(dashboardErrorKind(404)).toBe("failed");
    expect(dashboardErrorKind(null)).toBe("failed");
  });
});

describe("empty chart series", () => {
  test("returns no rows for every series when the overview has no points", () => {
    expect(buildUserSeries(overview(), "en")).toEqual([]);
    expect(buildRevenueSeries(overview(), "en")).toEqual([]);
    expect(buildAiSeries(overview(), "en")).toEqual([]);
    expect(buildPlanSeries(overview())).toEqual([]);
    expect(buildStatusSeries(overview(), (status) => status)).toEqual([]);
  });

  test("keeps an all-zero status distribution at share zero", () => {
    const points = buildStatusSeries(
      overview({
        subscriptions: {
          total: 0,
          active: 0,
          expiringSoon: 0,
          byStatus: [{ status: "active", count: 0 }],
          byPlan: [],
          quota: [],
        },
      }),
      (status) => status,
    );
    expect(points).toEqual([{ status: "active", count: 0, share: 0 }]);
  });
});

describe("multicurrency revenue", () => {
  test("never sums different currencies into one series", () => {
    const series = buildRevenueSeries(
      overview({
        revenue: {
          allTime: [
            { currency: "USD", amountMinor: 1250 },
            { currency: "DZD", amountMinor: 500 },
          ],
          inRange: [],
          daily: [
            { date: "2026-12-02", currency: "USD", amountMinor: 1000 },
            { date: "2026-12-01", currency: "DZD", amountMinor: 500 },
            { date: "2026-12-02", currency: "USD", amountMinor: 250 },
          ],
        },
      }),
      "en",
    );
    expect(series.map((entry) => entry.currency)).toEqual(["DZD", "USD"]);
    expect(series[0]?.points).toEqual([{ date: "2026-12-01", label: "Dec 1", amountMinor: 500 }]);
    expect(series[1]?.points).toEqual([{ date: "2026-12-02", label: "Dec 2", amountMinor: 1250 }]);
  });
});

describe("revenue KPI", () => {
  const total = (currency: string, amountMinor: number) => ({ currency, amountMinor });

  test("has no value or hint without revenue", () => {
    expect(revenueKpi({ allTime: [], inRange: [], daily: [] })).toEqual({
      primary: null,
      secondary: [],
      allTime: null,
    });
  });

  test("falls back to the all-time total when a single currency is in range", () => {
    expect(
      revenueKpi({ allTime: [total("USD", 900)], inRange: [total("USD", 100)], daily: [] }),
    ).toEqual({ primary: total("USD", 100), secondary: [], allTime: total("USD", 900) });
  });

  test("shows every other in-range currency instead of the all-time total", () => {
    const result = revenueKpi({
      allTime: [total("USD", 900)],
      inRange: [total("DZD", 500), total("USD", 100)],
      daily: [],
    });
    expect(result.primary).toEqual(total("DZD", 500));
    expect(result.secondary).toEqual([total("USD", 100)]);
    expect(result.allTime).toBeNull();
  });

  test("keeps the all-time total when nothing is in range", () => {
    expect(revenueKpi({ allTime: [total("DZD", 300)], inRange: [], daily: [] })).toEqual({
      primary: null,
      secondary: [],
      allTime: total("DZD", 300),
    });
  });
});

describe("plan labels", () => {
  test("uses the plan name when available", () => {
    expect(planLabel({ planId: "pro", planName: "Pro" })).toBe("Pro");
  });

  test("falls back to the plan id for an empty or whitespace name", () => {
    expect(planLabel({ planId: "pro", planName: "" })).toBe("pro");
    expect(planLabel({ planId: "pro", planName: "   " })).toBe("pro");
  });

  test("falls back to the plan id when the name is missing", () => {
    expect(planLabel({ planId: "pro" })).toBe("pro");
  });

  test("the plan chart series carries the fallback", () => {
    const series = buildPlanSeries(
      overview({
        subscriptions: {
          total: 2,
          active: 2,
          expiringSoon: 0,
          byStatus: [],
          byPlan: [
            { planId: "pro", planName: "Pro", count: 1 },
            { planId: "custom", planName: "", count: 1 },
          ],
          quota: [],
        },
      }),
    );
    expect(series).toEqual([
      { planId: "pro", planName: "Pro", count: 1 },
      { planId: "custom", planName: "custom", count: 1 },
    ]);
  });
});

describe("quota edges", () => {
  test("handles an unlimited plan and zero or invalid limits", () => {
    expect(quotaShare(5, null)).toBe(0);
    expect(quotaShare(0, 0)).toBe(0);
    expect(quotaShare(5, 0)).toBe(100);
    expect(quotaShare(50, 100)).toBe(50);
    expect(quotaShare(-3, 10)).toBe(0);
    expect(quotaShare(150, 100)).toBe(100);
    expect(quotaShare(Number.NaN, 100)).toBe(0);
  });
});

describe("invalid dates", () => {
  test("returns the raw day and an empty time instead of formatting garbage", () => {
    expect(dayLabel("not-a-date", "en")).toBe("not-a-date");
    expect(timeLabel("not-a-date", "en")).toBe("");
  });
});

describe("supported locales", () => {
  for (const locale of LOCALES) {
    test(`formats dates, numbers, money and shares for ${locale}`, () => {
      const label = dayLabel("2026-12-09", locale);
      expect(label).not.toBe("");
      expect(label).not.toBe("2026-12-09");
      expect(compactNumber(123_456, locale)).not.toBe("");
      expect(exactNumber(1_234, locale)).not.toBe("");
      expect(usdAmount(12.5, locale)).not.toBe("");
      expect(shareLabel(0.5, locale)).not.toBe("");
    });
  }

  test("falls back to English for an unknown locale", () => {
    expect(dayLabel("2026-12-09", "xx")).toBe(dayLabel("2026-12-09", "en"));
    expect(compactNumber(123_456, "xx")).toBe(compactNumber(123_456, "en"));
    expect(usdAmount(12.5, "xx")).toBe(usdAmount(12.5, "en"));
  });
});

describe("admin overview payload", () => {
  test("accepts a complete payload", () => {
    const payload = overview();
    expect(parseAdminOverview(payload)).toEqual(payload);
  });

  test("rejects an empty object", () => {
    expect(() => parseAdminOverview({})).toThrow(AdminOverviewPayloadError);
  });

  test("rejects a payload with a missing nested array", () => {
    const payload = { ...overview(), revenue: { allTime: [], inRange: [] } };
    expect(() => parseAdminOverview(payload)).toThrow(AdminOverviewPayloadError);
  });

  test("rejects a wrong field type", () => {
    const valid = overview();
    expect(() => parseAdminOverview({ ...valid, users: { ...valid.users, total: "3" } })).toThrow(
      AdminOverviewPayloadError,
    );
  });
});

describe("relative width", () => {
  test("clamps to a renderable percentage", () => {
    expect(relativeWidth(5, 10)).toBe(50);
    expect(relativeWidth(20, 10)).toBe(100);
    expect(relativeWidth(0, 0)).toBe(0);
    expect(relativeWidth(Number.NaN, 10)).toBe(0);
  });
});
