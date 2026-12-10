import type * as React from "react";
import { RefreshControl } from "react-native";
import { useResolveClassNames } from "uniwind";

/**
 * Pull-to-refresh with the shared theme color.
 *
 * RefreshControl takes native color props instead of classes, so the token is
 * resolved here once instead of in every scrolling screen.
 */
export function WalletRefreshControl({
  refreshing,
  onRefresh,
}: {
  refreshing: boolean;
  onRefresh: () => void;
}): React.JSX.Element {
  const color = useResolveClassNames("text-primary").color;
  return (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={onRefresh}
      tintColor={color}
      colors={color ? [color] : undefined}
    />
  );
}
