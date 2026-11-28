import * as React from "react";
import type { AdminOverview, AdminOverviewDays } from "@repo/contracts";
import { useDashboardOverview } from "./queries";
import { useOverviewStatusLabel } from "./use-overview-status-label";

export interface AdminOverviewWorkflow {
  readonly overview: AdminOverview | undefined;
  readonly days: AdminOverviewDays;
  readonly statusLabel: (status: string) => string;
  readonly pending: boolean;
  readonly failed: boolean;
  readonly onDaysChange: (days: AdminOverviewDays) => void;
  readonly onRetry: () => void;
}

/** Owns the reporting range, its query, and the status vocabulary. */
export function useAdminOverview(): AdminOverviewWorkflow {
  const statusLabel = useOverviewStatusLabel();
  const [days, setDays] = React.useState<AdminOverviewDays>(30);
  const query = useDashboardOverview(days);
  return {
    overview: query.data,
    days,
    statusLabel,
    pending: query.isPending,
    failed: query.isError && !query.data,
    onDaysChange: setDays,
    onRetry: () => void query.refetch(),
  };
}
