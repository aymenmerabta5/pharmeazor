import type * as React from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandWordmark } from "@/components/brand-mark";
import { ScreenSkeleton } from "@/components/screen-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** The public landing screen while the session-aware menu resolves. */
export function MarketingSkeleton(): React.JSX.Element {
  const insets = useSafeAreaInsets();
  return (
    <ScreenSkeleton scroll={false} className="bg-background">
      <View style={{ paddingTop: insets.top }}>
        <View className="border-b border-border bg-background">
          <View className="h-16 flex-row items-center justify-between gap-3 px-5">
            <BrandWordmark />
            <Skeleton className="size-11 rounded-full" />
          </View>
        </View>

        <ScrollView
          className="flex-1"
          contentContainerClassName="gap-8 px-5 pb-10 pt-8"
          contentContainerStyle={{ paddingBottom: insets.bottom + 40 }}
        >
          <View className="gap-4">
            <Skeleton className="h-3 w-32" />
            <View className="gap-1">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-4/5" />
            </View>
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
            <View className="gap-3 pt-3">
              <Skeleton className="h-12 w-full rounded-full" />
              <Skeleton className="h-12 w-full rounded-full" />
            </View>
          </View>

          <View className="gap-3">
            {[0, 1, 2].map((index) => (
              <View key={index} className="gap-3 rounded-[18px] border border-border bg-card p-5">
                <Skeleton className="h-3 w-8" />
                <View className="gap-2">
                  <Skeleton className="h-5 w-40" />
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-2/3" />
                </View>
              </View>
            ))}
          </View>

          <Skeleton className="mx-auto h-3 w-3/4" />
        </ScrollView>
      </View>
    </ScreenSkeleton>
  );
}
