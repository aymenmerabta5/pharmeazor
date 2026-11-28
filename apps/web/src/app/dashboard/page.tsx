import type * as React from "react";
import { cache, Suspense } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { isAdminRole } from "@repo/auth/roles";
import { getRequestUser } from "@repo/auth";
import type { AdminOverview } from "@repo/contracts";
import { createRequestApplicationForRequest } from "@repo/services/application";
import { DashboardSkeleton } from "@/features/dashboard/components/dashboard-skeleton";
import { DashboardView } from "@/features/dashboard/dashboard-view";

const getCachedSession = cache(async () => {
  const user = await getRequestUser(await headers());
  return user ? { user } : null;
});

/**
 * The overview is read on the server for the first paint and refreshed by the
 * client when the range changes. A failed read must not block the personal
 * dashboard: the section falls back to its own fetch and error state.
 */
async function loadOverview(isAdmin: boolean): Promise<AdminOverview | null> {
  if (!isAdmin) return null;
  try {
    const application = await createRequestApplicationForRequest(new Headers(await headers()));
    return await application.admin.overview({ days: 30 });
  } catch {
    return null;
  }
}

async function DashboardContent(): Promise<React.JSX.Element> {
  const session = await getCachedSession();
  if (!session?.user) redirect("/auth/sign-in");
  const isAdmin = isAdminRole(session.user.role);
  const overview = await loadOverview(isAdmin);
  return (
    <DashboardView
      user={{
        name: session.user.name,
        email: session.user.email,
        role: session.user.role,
      }}
      isAdmin={isAdmin}
      overview={overview}
    />
  );
}

export default function DashboardPage(): React.JSX.Element {
  return (
    <main className="min-h-[calc(100dvh-4rem)] bg-background text-foreground">
      <Suspense fallback={<DashboardSkeleton />}>
        <DashboardContent />
      </Suspense>
    </main>
  );
}
