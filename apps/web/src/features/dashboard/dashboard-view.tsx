"use client";
import type * as React from "react";
import dynamic from "next/dynamic";
import type { AdminOverview } from "@repo/contracts";
import { DashboardHeader } from "./components/dashboard-header";
import { IdentityActions } from "./components/identity-actions";
import { OverviewSkeleton } from "./components/overview/overview-skeleton";
import type { DashboardUser } from "./types";
import { useDashboardIdentity } from "./queries";

// The overview is the only consumer of Recharts. Loading it through
// next/dynamic keeps the chart library out of the dashboard bundle for every
// non-administrator: the chunk is only requested when the admin branch renders.
const AdminOverviewSection = dynamic(
  () => import("./admin-overview").then((module) => module.AdminOverviewSection),
  { loading: () => <OverviewSkeleton /> },
);

export function DashboardView({
  user,
  overview,
  isAdmin,
}: {
  user: DashboardUser;
  overview: AdminOverview | null;
  isAdmin: boolean;
}): React.JSX.Element {
  const identity = useDashboardIdentity(user);
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
      <DashboardHeader />
      <IdentityActions identity={identity} />
      {isAdmin ? <AdminOverviewSection initialOverview={overview} /> : null}
    </div>
  );
}
