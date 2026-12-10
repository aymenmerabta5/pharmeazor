"use client";

import type * as React from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartContainer } from "@/components/ui/chart";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { CHART_AXIS_TICK, CHART_TOOLTIP_STYLE } from "./chart-style";
import { ChartCard } from "./chart-card";
import { compactNumber, revenueAmountLabel, type DashboardRevenueSeries } from "../../model";

/**
 * Paid revenue per day, one chart per currency.
 *
 * The bars stay in minor units so a currency with a non-2 exponent would still
 * be exact; the axis divides by 100 only for a readable tick, and every tooltip
 * formats through the billing formatter, which knows the real exponent.
 */
export function RevenueChart({
  series,
}: {
  series: readonly DashboardRevenueSeries[];
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const locale = useSurfaceLocale();
  return (
    <ChartCard
      title={t("overview.revenue.title")}
      description={t("overview.revenue.description")}
      className="lg:col-span-7"
    >
      {series.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          {t("overview.revenue.empty")}
        </p>
      ) : (
        <div className="grid gap-6">
          {series.map((currencySeries) => (
            <div key={currencySeries.currency} className="min-w-0">
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                {currencySeries.currency}
              </p>
              <ChartContainer
                config={{ amount: { label: t("overview.revenue.series") } }}
                className="h-52 w-full"
                role="img"
                aria-label={
                  t("overview.revenue.description") + " (" + currencySeries.currency + ")"
                }
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={[...currencySeries.points]}>
                    <CartesianGrid vertical={false} strokeDasharray="3 3" />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      minTickGap={24}
                      tick={CHART_AXIS_TICK}
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      width={52}
                      tick={CHART_AXIS_TICK}
                      tickFormatter={(value) => compactNumber(Number(value) / 100, locale)}
                    />
                    <Tooltip
                      contentStyle={CHART_TOOLTIP_STYLE}
                      cursor={{ fill: "var(--muted)" }}
                      formatter={(value) => [
                        revenueAmountLabel(Number(value), currencySeries.currency, locale),
                        t("overview.revenue.series"),
                      ]}
                    />
                    <Bar
                      dataKey="amountMinor"
                      name={t("overview.revenue.series")}
                      fill="var(--chart-2)"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={36}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </ChartContainer>
            </div>
          ))}
        </div>
      )}
    </ChartCard>
  );
}
