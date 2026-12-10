"use client";

import type * as React from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartContainer } from "@/components/ui/chart";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { CHART_AXIS_TICK, CHART_TOOLTIP_STYLE } from "./chart-style";
import { ChartCard } from "./chart-card";
import { compactNumber, type DashboardAiPoint } from "../../model";

/** Model calls (bars) and total tokens (line) per day. */
export function AiChart({ points }: { points: readonly DashboardAiPoint[] }): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const locale = useSurfaceLocale();
  const empty = points.every((point) => point.calls === 0 && point.tokens === 0);
  return (
    <ChartCard
      title={t("overview.ai.title")}
      description={t("overview.ai.description")}
      className="lg:col-span-7"
    >
      {empty ? (
        <p className="py-16 text-center text-sm text-muted-foreground">{t("overview.ai.empty")}</p>
      ) : (
        <ChartContainer
          config={{
            calls: { label: t("overview.ai.calls") },
            tokens: { label: t("overview.ai.tokens") },
          }}
          className="h-64 w-full"
          role="img"
          aria-label={t("overview.ai.description")}
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={[...points]}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                minTickGap={24}
                tick={CHART_AXIS_TICK}
              />
              <YAxis
                yAxisId="calls"
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                width={44}
                tick={CHART_AXIS_TICK}
                tickFormatter={(value) => compactNumber(Number(value), locale)}
              />
              <YAxis
                yAxisId="tokens"
                orientation="right"
                tickLine={false}
                axisLine={false}
                width={48}
                tick={CHART_AXIS_TICK}
                tickFormatter={(value) => compactNumber(Number(value), locale)}
              />
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                cursor={{ fill: "var(--muted)" }}
                formatter={(value, name) => [compactNumber(Number(value), locale), String(name)]}
              />
              <Bar
                yAxisId="calls"
                dataKey="calls"
                name={t("overview.ai.calls")}
                fill="var(--chart-4)"
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
              />
              <Line
                yAxisId="tokens"
                type="monotone"
                dataKey="tokens"
                name={t("overview.ai.tokens")}
                stroke="var(--chart-3)"
                strokeWidth={2}
                dot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartContainer>
      )}
    </ChartCard>
  );
}
