"use client";

import type * as React from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartContainer } from "@/components/ui/chart";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { CHART_AXIS_TICK, CHART_TOOLTIP_STYLE } from "./chart-style";
import { ChartCard } from "./chart-card";
import { exactNumber, type DashboardPlanPoint } from "../../model";

/** Active subscriptions per plan, as a horizontal bar chart. */
export function PlansChart({
  points,
}: {
  points: readonly DashboardPlanPoint[];
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const locale = useSurfaceLocale();
  return (
    <ChartCard
      title={t("overview.subscriptions.byPlan")}
      description={t("overview.subscriptions.planDescription")}
      className="lg:col-span-5"
    >
      {points.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          {t("overview.subscriptions.empty")}
        </p>
      ) : (
        <ChartContainer
          config={{ count: { label: t("overview.subscriptions.active") } }}
          className="h-64 w-full"
          role="img"
          aria-label={t("overview.subscriptions.planDescription")}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={[...points]} layout="vertical">
              <CartesianGrid horizontal={false} strokeDasharray="3 3" />
              <XAxis
                type="number"
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                tick={CHART_AXIS_TICK}
              />
              <YAxis
                type="category"
                dataKey="planName"
                width={112}
                tickLine={false}
                axisLine={false}
                tick={CHART_AXIS_TICK}
              />
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                cursor={{ fill: "var(--muted)" }}
                formatter={(value) => [
                  exactNumber(Number(value), locale),
                  t("overview.subscriptions.active"),
                ]}
              />
              <Bar
                dataKey="count"
                name={t("overview.subscriptions.active")}
                fill="var(--chart-1)"
                radius={[0, 4, 4, 0]}
                maxBarSize={28}
              />
            </BarChart>
          </ResponsiveContainer>
        </ChartContainer>
      )}
    </ChartCard>
  );
}
