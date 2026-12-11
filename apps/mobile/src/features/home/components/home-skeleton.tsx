import type * as React from "react";
import { View } from "react-native";
import { ScreenSkeleton } from "@/components/screen-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** The signed-in home tab while the greeting and prompt mount. */
export function HomeSkeleton(): React.JSX.Element {
  return (
    <ScreenSkeleton className="gap-6">
      <View className="items-center gap-3 pt-6">
        <Skeleton className="size-14 rounded-2xl" />
        <Skeleton className="mt-2 h-3 w-28" />
        <Skeleton className="h-8 w-4/5" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="mt-3 h-16 w-full rounded-2xl" />
      </View>

      <View className="gap-3">
        <Skeleton className="h-5 w-36" />
        <View className="gap-3">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-[92px] w-full rounded-2xl" />
          ))}
        </View>
      </View>

      <View className="gap-3">
        <Skeleton className="h-5 w-28" />
        <View className="flex-row flex-wrap gap-2">
          {[0, 1].map((index) => (
            <Skeleton key={index} className="h-11 w-28 rounded-full" />
          ))}
        </View>
      </View>

      <Skeleton className="mx-auto h-3 w-3/4" />
    </ScreenSkeleton>
  );
}
