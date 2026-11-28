"use client";
import type * as React from "react";
import type { AdminOverview } from "@repo/contracts";
import { DashboardHeader } from "./components/dashboard-header";
import { IdentityActions } from "./components/identity-actions";
import { AdminOverviewSection } from "./admin-overview";
import type { DashboardUser } from "./types";
import { useDashboardIdentity } from "./queries";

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
