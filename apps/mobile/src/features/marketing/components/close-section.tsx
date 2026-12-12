import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/** The closing statement: one promise and one action. */
export function CloseSection(): React.JSX.Element {
  const t = useTranslations("home");
  return (
    <View className="items-center gap-3 text-center">
      <Text className="text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
        {t("closeEyebrow")}
      </Text>
      <Text
        accessibilityRole="header"
        className="text-center text-[28px] font-semibold leading-8 tracking-tight text-foreground"
      >
        {t("closeTitle")}
      </Text>
      <Text className="text-center text-sm leading-6 text-muted-foreground">
        {t("closeDescription")}
      </Text>
      <View className="w-full pt-2">
        <Link href="/pricing" asChild>
          <Button size="lg" className="w-full">
            {t("closePrimary")}
          </Button>
        </Link>
      </View>
    </View>
  );
}
