import type * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";

/**
 * One capability card, in the web landing's source-card grammar: a green
 * ordinal, a short title, and one sentence of plain explanation.
 */
export function FeatureCard({
  index,
  title,
  description,
}: {
  index: string;
  title: string;
  description: string;
}): React.JSX.Element {
  return (
    <View className="gap-3 rounded-[18px] border border-border bg-card p-5">
      <Text className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
        {index}
      </Text>
      <View className="gap-1.5">
        <Text className="text-lg font-semibold tracking-tight text-foreground">{title}</Text>
        <Text className="text-sm leading-6 text-muted-foreground">{description}</Text>
      </View>
    </View>
  );
}

/** A section head in the web landing grammar: eyebrow, title, lead. */
export function SectionHead({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}): React.JSX.Element {
  return (
    <View className="gap-2">
      <Text className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
        {eyebrow}
      </Text>
      <Text
        accessibilityRole="header"
        className="text-2xl font-semibold leading-8 tracking-tight text-foreground"
      >
        {title}
      </Text>
      <Text className="text-sm leading-6 text-muted-foreground">{description}</Text>
    </View>
  );
}
