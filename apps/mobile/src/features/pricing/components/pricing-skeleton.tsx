import type * as React from "react";
import { View } from "react-native";
import { ScreenSkeleton } from "@/components/screen-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** The pricing screen while the plan catalog and ownership load. */
export function PricingSkeleton(): React.JSX.Element {
  return (
    <ScreenSkeleton>
      <View className="gap-2">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-4 w-full" />
      </View>
      <Skeleton className="h-11 w-56 rounded-full" />
      <View className="gap-4">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-72 w-full rounded-3xl" />
        ))}
      </View>
      <Skeleton className="mx-auto h-3 w-64 max-w-full" />
    </ScreenSkeleton>
  );
}
