import type * as React from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScreenSkeleton } from "@/components/screen-skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * The sign-in, sign-up, recovery, and two-factor shell while their form
 * controllers mount. It mirrors `AuthFrame`, so the card does not jump when
 * the form replaces the skeleton.
 */
export function AuthSkeleton({
  safeArea = true,
}: {
  safeArea?: boolean;
} = {}): React.JSX.Element {
  const insets = useSafeAreaInsets();
  return (
    <ScreenSkeleton scroll={false} className="bg-background">
      <View
        style={safeArea ? { paddingTop: insets.top, paddingBottom: insets.bottom } : undefined}
        className="flex-1"
      >
        <ScrollView
          contentContainerClassName="flex-grow justify-center px-5 py-10"
          showsVerticalScrollIndicator={false}
        >
          <View className="w-full max-w-[430px] self-center gap-5">
            <Skeleton className="h-4 w-28" />
            <View className="rounded-3xl border border-border/80 bg-card p-6">
              <View className="items-center gap-4 pb-7">
                <Skeleton className="size-12 rounded-2xl" />
                <View className="items-center gap-2">
                  <Skeleton className="h-7 w-48" />
                  <Skeleton className="h-4 w-full max-w-[26rem]" />
                </View>
              </View>
              <View className="gap-5">
                <View className="flex-row gap-3">
                  <Skeleton className="h-11 flex-1 rounded-xl" />
                  <Skeleton className="h-11 flex-1 rounded-xl" />
                </View>
                <View className="gap-4">
                  {[0, 1].map((index) => (
                    <View key={index} className="gap-2">
                      <Skeleton className="h-4 w-24" />
                      <Skeleton className="h-11 w-full" />
                    </View>
                  ))}
                </View>
                <Skeleton className="h-11 w-full rounded-xl" />
              </View>
              <View className="mt-6 flex-row items-center justify-between border-t border-border/70 pt-5">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-4 w-24" />
              </View>
            </View>
          </View>
        </ScrollView>
      </View>
    </ScreenSkeleton>
  );
}
