import type * as React from "react";
import { View } from "react-native";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/**
 * The block that says the answer has no retrieved source behind it.
 *
 * It distinguishes "the corpus was searched and returned nothing" from "no
 * search happened", and it lists cited ids the search never returned instead of
 * dropping them from view.
 */
export function AgentSourceGapNotice({
  props,
}: {
  props: { unknownCitations: readonly string[]; searched: boolean };
}): React.JSX.Element {
  const t = useTranslations("agent");
  return (
    <View className="flex-row items-start gap-2.5 rounded-2xl border border-warning/30 bg-warning/5 px-3 py-3">
      <View className="min-w-0 flex-1">
        <Text className="text-xs font-medium text-foreground">{t("sourceGapTitle")}</Text>
        {props.unknownCitations.length > 0 ? (
          <Text className="mt-1 text-xs leading-5 text-muted-foreground">
            {t("sourceGapUnknown", { values: props.unknownCitations.join(", ") })}
          </Text>
        ) : (
          <Text className="mt-1 text-xs leading-5 text-muted-foreground">
            {props.searched ? t("sourceGapSearched") : t("sourceGapNone")}
          </Text>
        )}
      </View>
    </View>
  );
}
