import type * as React from "react";
import { Pressable, ScrollView, View } from "react-native";
import { BrandMark } from "@/components/brand-mark";
import { Text } from "@/components/ui/text";
import type { AgentSuggestion } from "../model";
import type { NamespaceTranslate } from "@/lib/i18n";

/**
 * The assistant before the first question.
 *
 * A new conversation is an invitation, not an empty log: the leaf introduces
 * the assistant, one sentence explains what it can answer, and the suggestion
 * cards give a thumb a real question to start with. The hierarchy mirrors the
 * web hero: mark, title, one-line description, then the question grid.
 */
export function AgentEmpty({
  suggestions,
  onSuggestion,
  error,
  t,
}: {
  suggestions: readonly AgentSuggestion[];
  onSuggestion: (question: string) => void;
  error: string | null;
  t: NamespaceTranslate<"agent">;
}): React.JSX.Element {
  return (
    <ScrollView
      className="flex-1"
      contentContainerClassName="flex-grow justify-center gap-6 px-5 py-8"
      keyboardShouldPersistTaps="handled"
    >
      <View className="items-center gap-4">
        <BrandMark size="large" />
        <Text
          accessibilityRole="header"
          className="max-w-[340px] text-center text-[28px] font-bold leading-[32px] tracking-[-0.035em]"
        >
          {t("title")}
        </Text>
        <Text className="max-w-[460px] text-center text-base leading-7 text-muted-foreground">
          {t("empty")}
        </Text>
      </View>
      {suggestions.length > 0 ? (
        <View className="gap-3">
          <Text className="px-1 text-[11px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
            {t("suggestionsTitle")}
          </Text>
          {suggestions.map((suggestion) => (
            <Pressable
              key={suggestion.key}
              accessibilityRole="button"
              accessibilityLabel={suggestion.question}
              onPress={() => onSuggestion(suggestion.question)}
              className="min-h-[108px] gap-2 rounded-xl border border-border/80 bg-card p-5 active:bg-accent/30"
            >
              <Text className="text-[11px] font-semibold uppercase tracking-[0.09em] text-primary/90">
                {suggestion.label}
              </Text>
              <Text className="text-[15px] leading-6 text-card-foreground">
                {suggestion.question}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" className="text-center text-sm text-destructive">
          {error}
        </Text>
      ) : null}
    </ScrollView>
  );
}
