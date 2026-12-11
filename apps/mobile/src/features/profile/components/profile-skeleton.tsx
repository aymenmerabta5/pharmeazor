import type * as React from "react";
import { View } from "react-native";
import { ScreenSkeleton } from "@/components/screen-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** The profile tab while the account identity loads. */
export function ProfileSkeleton(): React.JSX.Element {
  return (
    <ScreenSkeleton className="gap-5">
      <View className="gap-1">
        <Skeleton className="h-3 w-20" />
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
      </View>

      <View className="gap-3 overflow-hidden rounded-3xl border border-primary/25 bg-card p-5">
        <View className="flex-row items-center gap-4">
          <Skeleton className="size-16 rounded-full" />
          <View className="min-w-0 flex-1 gap-2">
            <Skeleton className="h-7 w-40 max-w-full" />
            <Skeleton className="h-4 w-52 max-w-full" />
            <Skeleton className="h-6 w-20 rounded-full" />
          </View>
        </View>
      </View>

      <View className="gap-4 rounded-[14px] border border-border bg-card py-5">
        <View className="px-5">
          <Skeleton className="h-6 w-28" />
        </View>
        <View className="gap-1 px-5">
          {[0, 1, 2, 3].map((index) => (
            <View key={index} className="min-h-16 flex-row items-center gap-3 py-3">
              <Skeleton className="size-10 shrink-0 rounded-lg" />
              <View className="min-w-0 flex-1 gap-1.5">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-48" />
              </View>
            </View>
          ))}
        </View>
      </View>

      <View className="gap-4 rounded-[14px] border border-border bg-card py-5">
        <View className="gap-1 px-5">
          <Skeleton className="h-6 w-28" />
          <Skeleton className="h-4 w-3/4" />
        </View>
        <View className="gap-3 px-5">
          <Skeleton className="h-10 w-full rounded-lg" />
          <Skeleton className="h-9 w-32 rounded-lg" />
        </View>
      </View>

      <View className="gap-4 rounded-[14px] border border-border bg-card py-5">
        <View className="gap-2 px-5">
          <Skeleton className="h-6 w-24" />
          <Skeleton className="h-3 w-3/4" />
        </View>
        <View className="px-5">
          <Skeleton className="h-10 w-full rounded-lg" />
        </View>
      </View>
    </ScreenSkeleton>
  );
}
