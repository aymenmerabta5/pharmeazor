import type * as React from "react";
import { View } from "react-native";
import { BrandMark } from "@/components/brand-mark";
import { Text } from "@/components/ui/text";

/**
 * The first screen a signed-in user sees.
 *
 * It follows the web assistant's empty state: the brand mark, one centred
 * question, one sentence of scope, then the prompt. There is no loud panel
 * around it, so the prompt stays the only obvious next action and the olive
 * is carried by the mark and the send control.
 */
export function HomeHero({
  greeting,
  title,
  description,
  prompt,
}: {
  greeting: string;
  title: string;
  description: string;
  prompt: React.ReactNode;
}): React.JSX.Element {
  return (
    <View className="items-center gap-3 pt-6">
      <BrandMark size="large" />
      <Text className="mt-2 text-xs font-semibold uppercase tracking-[0.14em] text-primary">
        {greeting}
      </Text>
      <Text
        accessibilityRole="header"
        className="text-center text-[28px] font-bold leading-8 tracking-[-0.035em] text-foreground"
      >
        {title}
      </Text>
      <Text className="max-w-[320px] text-center text-sm leading-6 text-muted-foreground">
        {description}
      </Text>
      <View className="w-full pt-3">{prompt}</View>
    </View>
  );
}
