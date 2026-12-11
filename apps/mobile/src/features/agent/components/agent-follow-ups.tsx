import type * as React from "react";
import { Pressable, View } from "react-native";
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
    <View className="mt-10">
      <Text
        accessibilityRole="header"
        className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground"
      >
        {t("followUpTitle")}
      </Text>
      <View className="mt-3 flex-col gap-2">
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
              className="min-h-14 flex-row items-center justify-between gap-4 rounded-xl border border-border/80 bg-card px-4 py-3 active:bg-accent/30"
            >
              <Text className="flex-1 text-[15px] leading-6 text-foreground">{question}</Text>
              <Text aria-hidden className="text-base text-muted-foreground">
                ›
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
