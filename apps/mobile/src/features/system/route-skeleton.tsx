import * as React from "react";
import { View } from "react-native";
import { ScreenSkeleton } from "@/components/screen-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { AppShellSkeleton } from "@/features/app-shell/components/app-shell-skeleton";
import { AdminSkeleton } from "@/features/admin-users/components/admin-skeleton";
import { useRequestedPathname } from "./use-requested-pathname";

// Billing lives on the stack route, not in the tab shell, so it uses the
// generic stack skeleton; /wallet remains only as a redirect alias there.
const TAB_ROUTES = new Set(["/home", "/assistant", "/profile"]);

/**
 * A generic page shape for the native auth boundary.
 *
 * The root layout gates every screen on the canonical query scope, so a
 * segment cannot render its own pending state while the session resolves.
 * This deliberately keeps only the shell and a few neutral blocks instead of
 * importing every feature skeleton: those imports would put every feature in
 * the root chunk. The destination screen paints its own route-shaped skeleton
 * as soon as it mounts.
 */
function GenericPageSkeleton({ compact = false }: { compact?: boolean }): React.JSX.Element {
  return (
    <ScreenSkeleton scroll={!compact}>
      <View className="gap-2">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-4 w-full" />
      </View>
      {[0, 1, 2].map((index) => (
        <View key={index} className="gap-2 rounded-xl border border-border p-4">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-4/5" />
        </View>
      ))}
    </ScreenSkeleton>
  );
}

export function RouteSkeleton(): React.JSX.Element {
  const pathname = useRequestedPathname();
  if (pathname === "/") return <GenericPageSkeleton />;
  if (pathname === "/2fa") {
    return (
      <AppShellSkeleton>
        <GenericPageSkeleton compact />
      </AppShellSkeleton>
    );
  }
  if (pathname.startsWith("/auth/")) return <GenericPageSkeleton />;
  if (pathname === "/admin") {
    return (
      <AppShellSkeleton>
        <AdminSkeleton />
      </AppShellSkeleton>
    );
  }
  if (TAB_ROUTES.has(pathname)) {
    return (
      <AppShellSkeleton tabs>
        <GenericPageSkeleton />
      </AppShellSkeleton>
    );
  }
  return (
    <AppShellSkeleton>
      <GenericPageSkeleton />
    </AppShellSkeleton>
  );
}
