import * as React from "react";
import type { AdminOverview, AdminOverviewDays } from "@repo/contracts";
import { DashboardOverviewRequestError, useDashboardOverview } from "./queries";
import { useOverviewStatusLabel } from "./use-overview-status-label";
import {
  dashboardErrorKind,
  overviewFailureState,
  overviewRefreshState,
  type DashboardErrorKind,
} from "./model";

export interface AdminOverviewWorkflow {
  readonly overview: AdminOverview | undefined;
  readonly days: AdminOverviewDays;
  readonly statusLabel: (status: string) => string;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly refreshFailed: boolean;
  readonly errorKind: DashboardErrorKind;
  readonly refreshing: boolean;
  readonly canRefresh: boolean;
  readonly onDaysChange: (days: AdminOverviewDays) => void;
  readonly onRetry: () => void;
  readonly onRefresh: () => void;
}

/** The HTTP status decides the action; anything else keeps the generic retry. */
function overviewErrorKind(error: unknown): DashboardErrorKind {
  return error instanceof DashboardOverviewRequestError
    ? dashboardErrorKind(error.status)
    : "failed";
}

/**
 * Owns the reporting range, its query, and the status vocabulary.
 *
 * A failed first load blocks the section; a failed refresh keeps the cached
 * snapshot visible and reports the failure beside it. `enabled` lets the screen
 * own the hook for the pull-to-refresh control without querying for a
 * non-administrator.
 */
export function useAdminOverview(options: { enabled?: boolean } = {}): AdminOverviewWorkflow {
  const statusLabel = useOverviewStatusLabel();
  const [days, setDays] = React.useState<AdminOverviewDays>(30);
  const query = useDashboardOverview(days, options.enabled ?? true);
  const failure = overviewFailureState({
    isError: query.isError,
    hasOverview: query.data !== undefined,
  });
  const refresh = overviewRefreshState({
    isFetching: query.isFetching,
    isPending: query.isPending,
  });
  // One guarded refetch serves the retry banner and pull-to-refresh: an
  // in-flight request is never cancelled and restarted by a second pull.
  const refetch = (): void => {
    if (!refresh.canRefresh) return;
    void query.refetch();
  };
  return {
    overview: query.data,
    days,
    statusLabel,
    pending: query.isPending,
    failed: failure === "blocking",
    refreshFailed: failure === "refresh",
    errorKind: overviewErrorKind(query.error),
    refreshing: refresh.refreshing,
    canRefresh: refresh.canRefresh,
    onDaysChange: setDays,
    onRetry: refetch,
    onRefresh: refetch,
  };
}
