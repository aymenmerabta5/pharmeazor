"use client";

import type * as React from "react";
import { RefreshCw } from "lucide-react";
import type { AdminOverview, AdminOverviewDays } from "@repo/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useSurfaceLocale, useSurfaceTranslations } from "@/lib/translations";
import {
  buildAiSeries,
  buildPlanSeries,
  buildRevenueSeries,
  buildUserSeries,
  timeLabel,
  type DashboardStatusPoint,
} from "../../model";
import { AiBreakdown } from "./ai-breakdown";
import { AiChart } from "./ai-chart";
import { OverviewSkeleton } from "./overview-skeleton";
import { OverviewStats } from "./overview-stats";
import { PlansChart } from "./plans-chart";
import { QuotaPanel } from "./quota-panel";
import { RangeSwitcher } from "./range-switcher";
import { RevenueChart } from "./revenue-chart";
import { StatusChart } from "./status-chart";
import { UsersChart } from "./users-chart";

/** Presentational shell for the administrator overview. */
export function OverviewSection({
  overview,
  days,
  rangeLabels,
  statusPoints,
  pending,
  failed,
  refreshFailed,
  refreshing,
  canRefresh,
  onDaysChange,
  onRetry,
  onRefresh,
}: {
  overview: AdminOverview | null;
  days: AdminOverviewDays;
  rangeLabels: Record<AdminOverviewDays, string>;
  statusPoints: readonly DashboardStatusPoint[];
  pending: boolean;
  failed: boolean;
  refreshFailed: boolean;
  refreshing: boolean;
  canRefresh: boolean;
  onDaysChange: (days: AdminOverviewDays) => void;
  onRetry: () => void;
  onRefresh: () => void;
}): React.JSX.Element {
  const t = useSurfaceTranslations("dashboard");
  const billing = useSurfaceTranslations("billing");
  const locale = useSurfaceLocale();

  return (
    <section className="space-y-5" aria-labelledby="dashboard-overview-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="dashboard-overview-title" className="text-xl font-semibold tracking-tight">
              {t("overview.title")}
            </h2>
            <Badge>{t("overview.badge")}</Badge>
          </div>
          <p className="max-w-[60ch] text-sm leading-6 text-muted-foreground">
            {t("overview.description")}
          </p>
          {overview ? (
            <p className="text-xs text-muted-foreground">
              {t("overview.updated", { time: timeLabel(overview.generatedAt, locale) })}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RangeSwitcher
            value={days}
            onChange={onDaysChange}
            label={t("overview.rangeLabel")}
            rangeLabels={rangeLabels}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRefresh}
            disabled={!canRefresh}
            aria-busy={refreshing}
          >
            <RefreshCw className={refreshing ? "animate-spin" : undefined} aria-hidden />
            {billing("refresh")}
          </Button>
        </div>
      </div>

      {pending ? <OverviewSkeleton /> : null}

      {failed ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-5 py-4"
        >
          <p className="text-sm text-destructive">{t("overview.error")}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("overview.retry")}
          </Button>
        </div>
      ) : null}

      {refreshFailed ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-5 py-3"
        >
          <p className="text-sm text-muted-foreground">{t("overview.error")}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("overview.retry")}
          </Button>
        </div>
      ) : null}

      {overview ? (
        <>
          <OverviewStats overview={overview} days={days} rangeLabels={rangeLabels} />
          <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
            <UsersChart points={buildUserSeries(overview, locale)} />
            <StatusChart points={statusPoints} />
            <RevenueChart series={buildRevenueSeries(overview, locale)} />
            <PlansChart points={buildPlanSeries(overview)} />
            <QuotaPanel quotas={overview.subscriptions.quota} />
            <AiChart points={buildAiSeries(overview, locale)} />
            <AiBreakdown models={overview.ai.byModel} topUsers={overview.ai.topUsers} />
          </div>
        </>
      ) : null}
    </section>
  );
}
