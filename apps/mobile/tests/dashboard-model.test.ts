import { describe, expect, test } from "bun:test";

import {
  bucketSeries,
  compactNumber,
  currencyAmountLabel,
  dashboardIdentityState,
  dashboardErrorKind,
  dayLabel,
  exactNumber,
  modelLabel,
  overviewFailureState,
  overviewRefreshState,
  planLabel,
  quotaPercent,
  relativeHeight,
  revenueKpi,
  timeLabel,
  usdAmount,
} from "../src/features/dashboard/model";

const LOCALES = ["en", "fr", "ar"] as const;

describe("dashboard identity state", () => {
  test("separates a failed session request from a signed-out visitor", () => {
    expect(dashboardIdentityState({ user: undefined, isPending: false, error: null })).toBe(
      "unauthenticated",
    );
    expect(
      dashboardIdentityState({
        user: undefined,
        isPending: false,
        error: new Error("session request failed"),
      }),
    ).toBe("error");
    expect(dashboardIdentityState({ user: undefined, isPending: true, error: null })).toBe(
      "loading",
    );
    expect(dashboardIdentityState({ user: { id: "user-1" }, isPending: false, error: null })).toBe(
      "authenticated",
    );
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
  test("returns no buckets for an empty series", () => {
    expect(bucketSeries([])).toEqual([]);
  });

  test("keeps a bar at zero when the series has no positive value", () => {
    expect(relativeHeight(0, 0)).toBe(0);
    expect(relativeHeight(5, 0)).toBe(0);
    expect(relativeHeight(Number.NaN, 10)).toBe(0);
  });
});

describe("bucketed series", () => {
  test("sums long series into at most fourteen buckets without losing the total", () => {
    const points = Array.from({ length: 30 }, (_, index) => ({
      date: `2026-12-${String(index + 1).padStart(2, "0")}`,
      label: `d${index}`,
      value: 1,
    }));
    const buckets = bucketSeries(points, 14);
    expect(buckets.length).toBeLessThanOrEqual(14);
    expect(buckets.reduce((total, bucket) => total + bucket.value, 0)).toBe(30);
  });
});

describe("multicurrency revenue", () => {
  test("formats each currency with its own code instead of merging them", () => {
    const usd = currencyAmountLabel(123_456, "USD", "en");
    const dzd = currencyAmountLabel(123_456, "DZD", "en");
    expect(usd).toContain("USD");
    expect(dzd).toContain("DZD");
    expect(usd).not.toBe(dzd);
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
  test("falls back to the plan id for a whitespace-only name", () => {
    expect(planLabel({ planId: "custom", planName: "   " })).toBe("custom");
  });

  test("keeps an available name and falls back for empty or missing ones", () => {
    expect(planLabel({ planId: "pro", planName: "Pro" })).toBe("Pro");
    expect(planLabel({ planId: "pro", planName: "" })).toBe("pro");
    expect(planLabel({ planId: "pro" })).toBe("pro");
  });
});

describe("quota edges", () => {
  test("handles an unlimited plan and zero or invalid limits", () => {
    expect(quotaPercent(5, null)).toBe(0);
    expect(quotaPercent(0, 0)).toBe(0);
    expect(quotaPercent(5, 0)).toBe(100);
    expect(quotaPercent(50, 100)).toBe(50);
    expect(quotaPercent(-3, 10)).toBe(0);
    expect(quotaPercent(150, 100)).toBe(100);
    expect(quotaPercent(Number.NaN, 100)).toBe(0);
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
    test(`formats dates, numbers and money for ${locale}`, () => {
      const label = dayLabel("2026-12-09", locale);
      expect(label).not.toBe("");
      expect(label).not.toBe("2026-12-09");
      expect(compactNumber(123_456, locale)).not.toBe("");
      expect(exactNumber(1_234, locale)).not.toBe("");
      expect(usdAmount(12.5, locale)).not.toBe("");
      expect(currencyAmountLabel(123_456, "DZD", locale)).toContain("DZD");
    });
  }

  test("falls back to English for an unknown locale", () => {
    expect(dayLabel("2026-12-09", "xx")).toBe(dayLabel("2026-12-09", "en"));
    expect(compactNumber(123_456, "xx")).toBe(compactNumber(123_456, "en"));
    expect(usdAmount(12.5, "xx")).toBe(usdAmount(12.5, "en"));
  });
});

describe("model labels", () => {
  test("joins the provider and model without hiding either", () => {
    expect(modelLabel({ provider: "groq", model: "openai/gpt-oss-120b" })).toBe(
      "groq · openai/gpt-oss-120b",
    );
  });
});
