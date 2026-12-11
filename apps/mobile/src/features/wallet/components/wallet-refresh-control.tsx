import type * as React from "react";
import { Platform, RefreshControl } from "react-native";
import { useResolveClassNames } from "uniwind";

/**
 * Pull-to-refresh with the shared theme color.
 *
 * RefreshControl takes native color props instead of classes, so the token is
 * resolved here once instead of in every scrolling screen. React Native Web has
 * no pull-to-refresh control, and rendering one there blanks the scroll view,
 * so the web build keeps the explicit Refresh button instead.
 */
export function WalletRefreshControl({
  refreshing,
  onRefresh,
}: {
  refreshing: boolean;
  onRefresh: () => void;
}): React.JSX.Element | null {
  const color = useResolveClassNames("text-primary").color;
  if (Platform.OS === "web") return null;
  return (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={onRefresh}
      tintColor={color}
      colors={color ? [color] : undefined}
    />
  );
}
