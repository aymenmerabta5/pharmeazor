import * as React from "react";
import { View } from "react-native";
import type { ErrorBoundaryProps } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useErrorBoundaryCopy } from "./use-error-boundary-copy";

/**
 * The root error boundary, exported as `ErrorBoundary` from `app/_layout.tsx`.
 *
 * It renders in place of the whole layout — providers included — so it cannot
 * use the i18n hook (that context is part of the tree that just failed). It
 * reads the existing `errors.unexpected.*` copy through the pure translate
 * helper instead, loading the device locale's catalog first so the strings
 * resolve instead of falling back to their keys.
 */
export function RootErrorBoundary({ error, retry }: ErrorBoundaryProps): React.JSX.Element {
  const { title, description, retryLabel } = useErrorBoundaryCopy(error);
  return (
    <View className="flex-1 items-center justify-center bg-background px-5 py-10">
      <View className="w-full max-w-[440px] gap-6">
        <View className="gap-2">
          <Text accessibilityRole="header" className="text-3xl font-semibold tracking-tight">
            {title}
          </Text>
          <Text className="max-w-[60ch] text-sm leading-6 text-muted-foreground">
            {description}
          </Text>
        </View>
        <View className="flex-row flex-wrap gap-3">
          <Button onPress={() => void retry()}>
            <Text>{retryLabel}</Text>
          </Button>
        </View>
      </View>
    </View>
  );
}
