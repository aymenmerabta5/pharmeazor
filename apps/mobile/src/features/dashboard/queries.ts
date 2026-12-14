import { queryOptions, useQuery } from "@tanstack/react-query";
import { parseAdminOverview, type AdminOverview, type AdminOverviewDays } from "@repo/contracts";
import { authClient } from "@/lib/auth-client";
import { mobileRouteHeaders, resolveMobileApiBaseUrl } from "@/lib/api-base-url";

/** Overview HTTP failure that keeps the status for the dashboard's action. */
export class DashboardOverviewRequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super("The dashboard overview request failed.");
    this.name = "DashboardOverviewRequestError";
    this.status = status;
  }
}

export function useDashboardIdentity() {
  const { data: session, isPending, error, refetch } = authClient.useSession();
  return {
    user: session?.user,
    isPending,
    error: error ?? null,
    retry: () => void refetch(),
  };
}

/**
 * The same project-owned route the web dashboard refreshes from.
 *
 * Identity travels in the Better Auth cookie, exactly like the oRPC client, so
 * the server resolves the administrator from the session and never from a
 * parameter.
 */
async function fetchDashboardOverview(days: AdminOverviewDays): Promise<AdminOverview> {
  const response = await fetch(`${resolveMobileApiBaseUrl()}/api/admin/overview?days=${days}`, {
    headers: await mobileRouteHeaders(),
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    throw new DashboardOverviewRequestError(response.status);
  }
  return parseAdminOverview(await response.json());
}

export function dashboardOverviewQueryOptions(days: AdminOverviewDays, enabled = true) {
  return queryOptions({
    queryKey: ["dashboard", "overview", days] as const,
    queryFn: () => fetchDashboardOverview(days),
    staleTime: 60_000,
    enabled,
  });
}

export function useDashboardOverview(days: AdminOverviewDays, enabled = true) {
  return useQuery(dashboardOverviewQueryOptions(days, enabled));
}
