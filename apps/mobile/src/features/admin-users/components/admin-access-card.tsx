import type * as React from "react";
import { View } from "react-native";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

/** What a signed-in non-administrator sees instead of the user list. */
export function AdminAccessCard(): React.JSX.Element {
  const t = useTranslations("adminUsers");
  return (
    <View className="flex-1 items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle className="text-center">{t("native.accessRequired")}</CardTitle>
          <Text className="text-center text-sm leading-6 text-muted-foreground">
            {t("native.accessDescription")}
          </Text>
        </CardHeader>
      </Card>
    </View>
  );
}
