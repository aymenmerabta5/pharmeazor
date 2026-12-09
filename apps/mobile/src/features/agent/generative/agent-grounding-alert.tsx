import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/**
 * The block on an answer that cites a passage the search never returned, or
 * states a number no retrieved passage contains.
 *
 * It presents the shared validation result; it never recomputes it.
 */
export function AgentGroundingAlert({
  props,
}: {
  props: { unknownCitations: readonly string[]; unsupportedNumbers: readonly string[] };
}): React.JSX.Element | null {
  const t = useTranslations("agent");
  const unknown = props.unknownCitations;
  const numbers = props.unsupportedNumbers;
  if (unknown.length === 0 && numbers.length === 0) return null;

  return (
    <Alert variant="destructive">
      <AlertTitle>{t("groundingBlockedTitle")}</AlertTitle>
      <View className="gap-1">
        {unknown.length > 0 ? (
          <Text className="text-xs leading-5">
            {t("groundingUnknownCitations", { values: unknown.join(", ") })}
          </Text>
        ) : null}
        {numbers.length > 0 ? (
          <Text className="text-xs leading-5">
            {t("groundingUnsupportedNumbers", { values: numbers.join(", ") })}
          </Text>
        ) : null}
      </View>
    </Alert>
  );
}
