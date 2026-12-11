import type * as React from "react";
import { Pressable, View } from "react-native";
import { Link, type Href } from "expo-router";
import { Text } from "@/components/ui/text";

/** One destination row: leading tile, label, trailing chevron. */
export function ActionRow({
  href,
  monogram,
  label,
  divided,
}: {
  href: Href;
  monogram: string;
  label: string;
  divided: boolean;
}): React.JSX.Element {
  return (
    <Link href={href} asChild>
      <Pressable
        accessibilityRole="link"
        className={
          divided
            ? "min-h-16 flex-row items-center gap-3 border-t border-border py-3 active:opacity-70"
            : "min-h-16 flex-row items-center gap-3 py-3 active:opacity-70"
        }
      >
        <View className="size-10 shrink-0 items-center justify-center rounded-lg bg-muted">
          <Text className="text-xs font-bold tracking-wide text-muted-foreground">{monogram}</Text>
        </View>
        <Text className="min-w-0 flex-1 text-sm font-medium">{label}</Text>
        <Text className="text-lg text-muted-foreground">›</Text>
      </Pressable>
    </Link>
  );
}
