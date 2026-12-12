import type * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/** The unknown-or-revoked token state: a heading, the reason, and the way home. */
export function ShareMissing({
  message,
  onBack,
}: {
  message: string;
  onBack: () => void;
}): React.JSX.Element {
  const errors = useTranslations("errors");
  return (
    <View className="flex-1 items-center justify-center px-5 py-10">
      <View className="w-full max-w-[440px] gap-6">
        <View className="gap-2">
          <Text accessibilityRole="header" className="text-3xl font-semibold tracking-tight">
            {errors("notFoundTitle")}
          </Text>
          <Text className="text-sm leading-6 text-muted-foreground">{message}</Text>
        </View>
        <View className="flex-row flex-wrap gap-3">
          <Button onPress={onBack}>
            <Text>{errors("backHome")}</Text>
          </Button>
        </View>
      </View>
    </View>
  );
}

/** The reading placeholder shown while the snapshot (or the identity) loads. */
export function ShareLoading(): React.JSX.Element {
  return (
    <View accessibilityRole="progressbar" className="flex-1 gap-4 px-5 py-8">
      <View className="h-3 w-28 rounded bg-muted" />
      <View className="h-8 w-2/3 rounded bg-muted" />
      <View className="h-20 rounded-xl bg-muted" />
      <View className="h-28 w-5/6 rounded-xl bg-muted" />
      <View className="h-24 rounded-xl bg-muted" />
    </View>
  );
}

/** A failed read of a well-formed token, with its retry. */
export function ShareError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}): React.JSX.Element {
  const common = useTranslations("common");
  return (
    <View className="flex-1 items-center justify-center px-5 py-10">
      <View className="w-full max-w-[440px] gap-4">
        <Text accessibilityRole="alert" className="text-sm leading-6 text-destructive">
          {message}
        </Text>
        <Button onPress={onRetry} className="self-start">
          <Text>{common("retry")}</Text>
        </Button>
      </View>
    </View>
  );
}
