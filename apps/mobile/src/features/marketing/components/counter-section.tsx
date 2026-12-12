import type * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { HOME_QUESTIONS } from "../model";
import { SectionHead } from "./feature-card";

/**
 * The counter questions.
 *
 * Each card is a real question with the shape of the answer under it. The
 * cards are not feature names; they are the work the assistant is asked to do.
 */
export function CounterSection(): React.JSX.Element {
  const t = useTranslations("home");
  return (
    <View className="gap-5">
      <SectionHead
        eyebrow={t("counterEyebrow")}
        title={t("counterTitle")}
        description={t("counterDescription")}
      />
      <View className="gap-3">
        {HOME_QUESTIONS.map((question, index) => (
          <View key={question.id} className="gap-3 rounded-[18px] border border-border bg-card p-5">
            <Text className="text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
              {String(index + 1).padStart(2, "0")}
            </Text>
            <View className="gap-1.5">
              <Text className="text-lg font-semibold tracking-tight text-foreground">
                {t(question.titleKey)}
              </Text>
              <Text className="text-sm font-medium leading-6 text-foreground">
                {t(question.questionKey)}
              </Text>
              <Text className="text-sm leading-6 text-muted-foreground">
                {t(question.answerKey)}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
