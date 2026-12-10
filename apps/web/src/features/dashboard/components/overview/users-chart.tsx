"use client";

import type * as React from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartContainer } from "@/components/ui/chart";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { CHART_AXIS_TICK, CHART_TOOLTIP_STYLE } from "./chart-style";
import { ChartCard } from "./chart-card";
import { compactNumber, type DashboardCountPoint } from "../../model";

/** New accounts per day for the selected period. */
export function UsersChart({
  points,
}: {
  points: readonly DashboardCountPoint[];
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const locale = useSurfaceLocale();
  const empty = points.every((point) => point.count === 0);
  return (
    <ChartCard
      title={t("overview.users.title")}
      description={t("overview.users.description")}
      className="lg:col-span-7"
    >
      {empty ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          {t("overview.users.empty")}
        </p>
      ) : (
        <ChartContainer
          config={{ count: { label: t("overview.users.series") } }}
          className="h-64 w-full"
          role="img"
          aria-label={t("overview.users.description")}
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={[...points]}>
              <defs>
                <linearGradient id="dashboard-users-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.32} />
                  <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                minTickGap={24}
                tick={CHART_AXIS_TICK}
              />
              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                width={44}
                tick={CHART_AXIS_TICK}
                tickFormatter={(value) => compactNumber(Number(value), locale)}
              />
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                cursor={{ stroke: "var(--border)" }}
                formatter={(value) => [
                  compactNumber(Number(value), locale),
                  t("overview.users.series"),
                ]}
              />
              <Area
                type="monotone"
                dataKey="count"
                name={t("overview.users.series")}
                stroke="var(--chart-1)"
                strokeWidth={2}
                fill="url(#dashboard-users-fill)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </ChartContainer>
      )}
    </ChartCard>
  );
}
