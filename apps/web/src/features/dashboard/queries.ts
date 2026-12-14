"use client";
import { useSyncExternalStore } from "react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { parseAdminOverview, type AdminOverview, type AdminOverviewDays } from "@repo/contracts";
import { identityClient } from "@/lib/auth-client";
import { useQueryAuthSession } from "@/components/query-auth-boundary";

export interface DashboardIdentityUser {
  name?: string | null;
  email?: string | null;
  role?: unknown;
}

const subscribeToHydration = () => () => undefined;
const clientSnapshot = () => true;
const serverSnapshot = () => false;

/** Overview HTTP failure that keeps the status for the dashboard's action. */
export class DashboardOverviewRequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super("The dashboard overview request failed.");
    this.name = "DashboardOverviewRequestError";
    this.status = status;
  }
}

/**
 * The overview is served by a project-owned route rather than oRPC because the
 * generated contract and router are generator-owned. The mobile app calls the
 * same route, so the aggregation exists once.
 */
export function dashboardOverviewQueryOptions(
  days: AdminOverviewDays,
  initialData?: AdminOverview,
) {
  return queryOptions({
    queryKey: ["dashboard", "overview", days] as const,
    queryFn: async (): Promise<AdminOverview> => {
      const response = await fetch("/api/admin/overview?days=" + String(days), {
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) {
        throw new DashboardOverviewRequestError(response.status);
      }
      return parseAdminOverview(await response.json());
    },
    initialData,
    staleTime: 60_000,
  });
}

export function useDashboardOverview(days: AdminOverviewDays, initialData?: AdminOverview) {
  return useQuery(dashboardOverviewQueryOptions(days, initialData));
}

export function useDashboardIdentity(initialUser?: DashboardIdentityUser) {
  const session = identityClient.useSession();
  const canonical = useQueryAuthSession();
  const hydrated = useSyncExternalStore(subscribeToHydration, clientSnapshot, serverSnapshot);
  const pending = canonical?.hasCanonicalApi ? canonical.isPending : session.isPending;
  const error = canonical?.hasCanonicalApi ? canonical.error : session.error;
  const liveUser = canonical?.hasCanonicalApi ? canonical.currentRequest?.user : session.data?.user;
  const user: DashboardIdentityUser | null | undefined = hydrated
    ? pending || error
      ? null
      : liveUser
    : (initialUser ?? liveUser);
  return { user, pending: hydrated && pending, error: hydrated ? error : null };
}
