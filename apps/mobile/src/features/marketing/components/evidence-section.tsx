import type * as React from "react";
import { View } from "react-native";
import { BookOpenCheck } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { HOME_SOURCES } from "../model";
import { FeatureCard, SectionHead } from "./feature-card";

/**
 * The anatomy of an answer.
 *
 * The three cards name the source families a pharmacy answer can rest on, and
 * the strip underneath states the rule that keeps them attached: a claim
 * without a passage is not shipped.
 */
export function EvidenceSection(): React.JSX.Element {
  const t = useTranslations("home");
  const iconColor = useResolveClassNames("text-primary").color;
  return (
    <View className="gap-5">
      <SectionHead
        eyebrow={t("evidenceEyebrow")}
        title={t("evidenceTitle")}
        description={t("evidenceDescription")}
      />
      <View className="gap-3">
        {HOME_SOURCES.map((source, index) => (
          <FeatureCard
            key={source.id}
            index={String(index + 1).padStart(2, "0")}
            title={t(source.titleKey)}
            description={t(source.descriptionKey)}
          />
        ))}
      </View>
      <View className="flex-row items-start gap-3">
        <BookOpenCheck size={20} strokeWidth={1.8} color={iconColor} />
        <Text className="min-w-0 flex-1 text-sm leading-6 text-muted-foreground">
          {t("counterSourceNote")}
        </Text>
      </View>
    </View>
  );
}
