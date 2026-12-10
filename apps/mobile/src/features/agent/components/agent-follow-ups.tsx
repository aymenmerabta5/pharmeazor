import type * as React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Text } from "@/components/ui/text";
import type { NamespaceTranslate } from "@/lib/i18n";

const FOLLOW_UPS = [
  "followUpEquivalents",
  "followUpPrecautions",
  "followUpDoseDisagreement",
] as const;

/**
 * Questions a reader is likely to ask next, under the last settled answer.
 *
 * They are ordinary prompts: pressing one sends it through the same flow as
 * the composer, so the answer arrives as a normal turn. The row is compact and
 * scrolls horizontally, because the questions are longer than a phone width.
 */
export function AgentFollowUps({
  onAsk,
  disabled,
  t,
}: {
  onAsk(question: string): void;
  disabled: boolean;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  return (
    <View className="mt-4">
      <Text
        accessibilityRole="header"
        className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
      >
        {t("followUpTitle")}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="mt-2"
        contentContainerClassName="flex-row gap-2"
      >
        {FOLLOW_UPS.map((key) => {
          const question = t(key);
          return (
            <Pressable
              key={key}
              accessibilityRole="button"
              accessibilityLabel={question}
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={() => onAsk(question)}
              className="min-h-11 justify-center rounded-full border border-border bg-background px-4 py-2 active:bg-accent"
            >
              <Text className="text-[13px] leading-5 text-foreground">{question}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
