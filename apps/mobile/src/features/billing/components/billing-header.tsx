import * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Text } from "@/components/ui/text";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { NamespaceTranslate } from "@/lib/i18n";

export interface BillingHeaderProps {
  readonly t: NamespaceTranslate<"billing">;
  readonly actionError: string | null;
  readonly hasReadError: boolean;
}

export function BillingHeader({
  t,
  actionError,
  hasReadError,
}: BillingHeaderProps): React.JSX.Element {
  return (
    <>
      <View className="flex-row items-start justify-between gap-3">
        <View className="min-w-0 flex-1 gap-2">
          <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
            {t("title")}
          </Text>
          <Text className="max-w-[65ch] text-sm leading-6 text-muted-foreground">
            {t("mobileDescription")}
          </Text>
        </View>
        <Link href="/dashboard" asChild>
          <Button variant="outline" size="sm">
            <Text>{t("dashboard")}</Text>
          </Button>
        </Link>
      </View>
      {actionError ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}
      {hasReadError ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{t("dataUnavailable")}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
