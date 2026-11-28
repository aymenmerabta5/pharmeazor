"use client";

import type * as React from "react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { ChartContainer } from "@/components/ui/chart";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import { CHART_TOOLTIP_STYLE } from "./chart-style";
import { ChartCard } from "./chart-card";
import { CHART_COLORS, exactNumber, shareLabel, type DashboardStatusPoint } from "../../model";

/** Subscription status distribution as a donut with a readable legend. */
export function StatusChart({
  points,
}: {
  points: readonly DashboardStatusPoint[];
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const locale = useSurfaceLocale();
  const data = points.map((point, index) => ({
    ...point,
    fill: CHART_COLORS[index % CHART_COLORS.length] ?? CHART_COLORS[0],
  }));
  return (
    <ChartCard
      title={t("overview.subscriptions.byStatus")}
      description={t("overview.subscriptions.statusDescription")}
      className="lg:col-span-5"
    >
      {data.length === 0 ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          {t("overview.subscriptions.empty")}
        </p>
      ) : (
        <div className="flex min-w-0 flex-col items-center gap-4 sm:flex-row">
          <ChartContainer
            config={{ count: { label: t("overview.subscriptions.total") } }}
            className="h-48 w-48 shrink-0"
            role="img"
            aria-label={t("overview.subscriptions.statusDescription")}
          >
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data}
                  dataKey="count"
                  nameKey="status"
                  innerRadius={52}
                  outerRadius={80}
                  paddingAngle={2}
                  strokeWidth={0}
                >
                  {data.map((entry) => (
                    <Cell key={entry.status} fill={entry.fill} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={CHART_TOOLTIP_STYLE}
                  formatter={(value, name) => [exactNumber(Number(value), locale), String(name)]}
                />
              </PieChart>
            </ResponsiveContainer>
          </ChartContainer>
          <ul className="min-w-0 flex-1 space-y-2">
            {data.map((entry) => (
              <li key={entry.status} className="flex min-w-0 items-center gap-2 text-sm">
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: entry.fill }}
                />
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {entry.status}
                </span>
                <span className="shrink-0 font-medium tabular-nums">
                  {exactNumber(entry.count, locale)}
                </span>
                <span className="w-10 shrink-0 text-end text-xs tabular-nums text-muted-foreground">
                  {shareLabel(entry.share, locale)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}
