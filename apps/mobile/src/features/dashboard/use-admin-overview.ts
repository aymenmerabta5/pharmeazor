import * as React from "react";
import type { AdminOverview, AdminOverviewDays } from "@repo/contracts";
import { useDashboardOverview } from "./queries";
import { useOverviewStatusLabel } from "./use-overview-status-label";
import { overviewFailureState } from "./model";

export interface AdminOverviewWorkflow {
  readonly overview: AdminOverview | undefined;
  readonly days: AdminOverviewDays;
  readonly statusLabel: (status: string) => string;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly refreshFailed: boolean;
  readonly onDaysChange: (days: AdminOverviewDays) => void;
  readonly onRetry: () => void;
}

/**
 * Owns the reporting range, its query, and the status vocabulary.
 *
 * A failed first load blocks the section; a failed refresh keeps the cached
 * snapshot visible and reports the failure beside it.
 */
export function useAdminOverview(): AdminOverviewWorkflow {
  const statusLabel = useOverviewStatusLabel();
  const [days, setDays] = React.useState<AdminOverviewDays>(30);
  const query = useDashboardOverview(days);
  const failure = overviewFailureState({
    isError: query.isError,
    hasOverview: query.data !== undefined,
  });
  return {
    overview: query.data,
    days,
    statusLabel,
    pending: query.isPending,
    failed: failure === "blocking",
    refreshFailed: failure === "refresh",
    onDaysChange: setDays,
    onRetry: () => void query.refetch(),
  };
}
