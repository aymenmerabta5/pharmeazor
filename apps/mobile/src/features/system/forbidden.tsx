import * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Text } from "@/components/ui/text";
import { Button } from "@/components/ui/button";
import { useTranslations } from "@/lib/i18n";

export function ForbiddenScreen(): React.JSX.Element {
  const t = useTranslations("errors");
  return (
    <View className="flex-1 items-center justify-center bg-background px-5 py-10">
      <View className="w-full max-w-[440px] gap-6">
        <View className="gap-2">
          <Text accessibilityRole="header" className="text-3xl font-semibold tracking-tight">
            {t("forbiddenTitle")}
          </Text>
          <Text className="max-w-[60ch] text-sm leading-6 text-muted-foreground">
            {t("forbiddenDescription")}
          </Text>
        </View>
        <View className="flex-row flex-wrap gap-3">
          <Link href="/" asChild>
            <Button>
              <Text>{t("backHome")}</Text>
            </Button>
          </Link>
        </View>
      </View>
    </View>
  );
}
