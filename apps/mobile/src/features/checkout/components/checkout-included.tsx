import type * as React from "react";
import { View } from "react-native";
import { Check } from "lucide-react-native";
import { useResolveClassNames } from "uniwind";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/** What every plan includes, stated under the order summary. */
export function CheckoutIncluded(): React.JSX.Element {
  const t = useTranslations("checkout");
  const checkColor = useResolveClassNames("text-primary").color;
  return (
    <View className="gap-2 rounded-lg border border-border bg-card p-5">
      <View className="flex-row items-start gap-2">
        <Check size={16} strokeWidth={2} color={checkColor} />
        <Text className="text-sm">{t("includedAssistant")}</Text>
      </View>
      <View className="flex-row items-start gap-2">
        <Check size={16} strokeWidth={2} color={checkColor} />
        <Text className="text-sm">{t("includedCancel")}</Text>
      </View>
    </View>
  );
}
