import type * as React from "react";
import { Pressable, View } from "react-native";
import { Text } from "@/components/ui/text";

export interface HomeSuggestion {
  readonly key: string;
  readonly label: string;
  readonly question: string;
}

/**
 * Four likely questions, stacked at phone width like the web suggestion grid.
 *
 * Each card is a real question, not a feature name, with the label in the
 * primary colour above it. Tapping sends the question straight to the
 * assistant, so the card itself is the action.
 */
export function HomeSuggestions({
  title,
  items,
  onSelect,
}: {
  title: string;
  items: readonly HomeSuggestion[];
  onSelect: (question: string) => void;
}): React.JSX.Element {
  return (
    <View className="gap-3">
      <Text className="px-1 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {title}
      </Text>
      <View className="gap-3">
        {items.map((item) => (
          <SuggestionCard key={item.key} item={item} onSelect={onSelect} />
        ))}
      </View>
    </View>
  );
}

function SuggestionCard({
  item,
  onSelect,
}: {
  item: HomeSuggestion;
  onSelect: (question: string) => void;
}): React.JSX.Element {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.question}
      onPress={() => onSelect(item.question)}
      className="min-h-[92px] gap-2 rounded-2xl border border-border/80 bg-card p-4 active:bg-accent"
    >
      <Text className="text-[11px] font-semibold uppercase tracking-[0.09em] text-primary">
        {item.label}
      </Text>
      <Text className="text-[15px] leading-6 text-card-foreground">{item.question}</Text>
    </Pressable>
  );
}
