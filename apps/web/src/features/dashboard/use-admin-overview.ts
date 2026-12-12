"use client";

import { useState } from "react";
import type { AdminOverview, AdminOverviewDays } from "@repo/contracts";
import { useDashboardOverview } from "./queries";
import { useOverviewStatusLabel } from "./use-overview-status-label";
import { buildStatusSeries, overviewFailureState, type DashboardStatusPoint } from "./model";

export interface AdminOverviewWorkflow {
  readonly overview: AdminOverview | null;
  readonly days: AdminOverviewDays;
  readonly statusPoints: readonly DashboardStatusPoint[];
  readonly pending: boolean;
  readonly failed: boolean;
  readonly refreshFailed: boolean;
  readonly onDaysChange: (days: AdminOverviewDays) => void;
  readonly onRetry: () => void;
}

/**
 * Owns the reporting range, its query, and the status vocabulary.
 *
 * The server snapshot seeds the first render, so switching to 30 days never
 * refetches data the page already has. A failed first load blocks the section;
 * a failed refresh keeps the cached snapshot visible and reports the failure
 * beside it. Composition renders the result; it does not hold the range itself.
 */
export function useAdminOverview(initialOverview: AdminOverview | null): AdminOverviewWorkflow {
  const statusLabel = useOverviewStatusLabel();
  const [days, setDays] = useState<AdminOverviewDays>(initialOverview?.days ?? 30);
  const initialData =
    initialOverview && initialOverview.days === days ? initialOverview : undefined;
  const query = useDashboardOverview(days, initialData);
  const overview = query.data ?? null;
  const failure = overviewFailureState({
    isError: query.isError,
    hasOverview: overview !== null,
  });
  return {
    overview,
    days,
    statusPoints: overview ? buildStatusSeries(overview, statusLabel) : [],
    pending: query.isPending,
    failed: failure === "blocking",
    refreshFailed: failure === "refresh",
    onDaysChange: setDays,
    onRetry: () => void query.refetch(),
  };
}
