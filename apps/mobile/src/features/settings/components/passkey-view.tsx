"use client";
import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { useSurfaceTranslations } from "@/lib/translations";
import type { PasskeyManagement } from "../use-passkey-management";
import { PasskeyRegisterForm } from "./passkey-register-form";

export { PasskeyRowView } from "./passkey-row";

/** The passkeys card: the count, the read failure, registration, and the list. */
export function PasskeyView({
  model,
  children,
}: {
  model: PasskeyManagement;
  children: React.ReactNode;
}): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const common = useSurfaceTranslations("common");
  return (
    <Card>
      <CardHeader>
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle>{t("passkeys.title")}</CardTitle>
          {model.readSucceeded || model.passkeys.length > 0 ? (
            <Badge variant="secondary">
              <Text>{model.passkeys.length}</Text>
            </Badge>
          ) : null}
        </View>
        <CardDescription>{t("passkeys.description")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        {model.error ? (
          <Alert accessibilityRole="alert" variant="destructive">
            <AlertTitle>{t("passkeys.errorTitle")}</AlertTitle>
            <AlertDescription>{model.error}</AlertDescription>
            <Button size="sm" variant="outline" disabled={model.refreshing} onPress={model.retry}>
              <Text>{common("retry")}</Text>
            </Button>
          </Alert>
        ) : null}
        <PasskeyRegisterForm model={model} />
        {model.loading ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={common("loading")}
            className="gap-3 rounded-xl border border-border p-4"
          >
            {[0, 1].map((index) => (
              <View key={index} className="flex-row items-center justify-between gap-4">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </View>
            ))}
          </View>
        ) : model.passkeys.length ? (
          <View className="overflow-hidden rounded-xl border border-border">{children}</View>
        ) : model.readSucceeded ? (
          <Text className="text-sm text-muted-foreground">{t("passkeys.empty")}</Text>
        ) : null}
      </CardContent>
    </Card>
  );
}
