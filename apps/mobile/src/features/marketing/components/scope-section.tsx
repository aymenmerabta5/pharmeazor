import type * as React from "react";
import { View } from "react-native";
import { ShieldCheck } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { HOME_LIMITS } from "../model";
import { SectionHead } from "./feature-card";

/**
 * The limits band.
 *
 * A pharmacy assistant earns trust by stating what it will not do. The three
 * rules stack as icon rows under the section head, one commitment per row.
 */
export function ScopeSection(): React.JSX.Element {
  const t = useTranslations("home");
  const iconColor = useResolveClassNames("text-primary").color;
  return (
    <View className="gap-5">
      <SectionHead
        eyebrow={t("scopeEyebrow")}
        title={t("scopeTitle")}
        description={t("scopeDescription")}
      />
      <View className="gap-4">
        {HOME_LIMITS.map((limit) => (
          <View key={limit.id} className="flex-row items-start gap-3">
            <ShieldCheck size={20} strokeWidth={1.8} color={iconColor} />
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-base font-semibold tracking-tight text-foreground">
                {t(limit.titleKey)}
              </Text>
              <Text className="text-sm leading-6 text-muted-foreground">
                {t(limit.descriptionKey)}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
