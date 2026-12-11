import * as React from "react";
import { View } from "react-native";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { usePlatformI18n } from "@/lib/i18n";
import { useSurfaceTranslations } from "@/lib/translations";
import { SettingsFeedback } from "./settings-field";
import { sessionDevice } from "../model";

import type { IdentitySessions } from "../use-identity-sessions";
export function SessionsView({ model }: { model: IdentitySessions }): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const { locale } = usePlatformI18n();
  const dateFormatter = React.useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  );
  return (
    <Card>
      <CardHeader>
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          <CardTitle>{t("sessions.title")}</CardTitle>
          {model.readSucceeded || model.sessions.length > 0 ? (
            <Badge variant="secondary">
              <Text>{model.sessions.length}</Text>
            </Badge>
          ) : null}
        </View>
        <CardDescription>{t("sessions.description")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        <SettingsFeedback
          error={
            model.error
              ? model.errorSource === "read"
                ? t("errors.sessionsLoad")
                : t("errors.sessionRevoke")
              : null
          }
        />
        <View className="flex-row flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={model.isRefreshing} onPress={model.refresh}>
            <Text>{model.isRefreshing ? t("sessions.loading") : t("sessions.refresh")}</Text>
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={model.sessions.length <= 1 || model.isRevokingOthers}
            onPress={model.revokeOtherSessions}
          >
            <Text>
              {model.isRevokingOthers ? t("sessions.revokingOthers") : t("sessions.revokeOthers")}
            </Text>
          </Button>
        </View>
        {model.isLoading ? (
          <View
            accessibilityRole="progressbar"
            accessibilityLabel={t("sessions.loading")}
            className="gap-3 rounded-xl border border-border p-4"
          >
            {[0, 1, 2].map((index) => (
              <View key={index} className="flex-row items-center justify-between gap-4">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </View>
            ))}
          </View>
        ) : model.readSucceeded && model.sessions.length === 0 ? (
          <Text className="text-sm text-muted-foreground">{t("sessions.empty")}</Text>
        ) : (
          <View className="overflow-hidden rounded-xl border border-border">
            {model.sessions.map((session, index) => {
              const isCurrent = session.id === model.currentSessionId;
              const isRevoking = model.pendingSessionId === session.id;
              const device = sessionDevice(session.userAgent);
              const deviceLabel =
                device.browser && device.platform
                  ? t("sessions.deviceSummary", {
                      browser: device.browser,
                      platform: device.platform,
                    })
                  : (device.browser ?? device.platform ?? t("sessions.unknownDevice"));
              const ipAddress = session.ipAddress?.trim();
              return (
                <View
                  key={session.id}
                  className={index === 0 ? "gap-3 p-4" : "gap-3 border-t border-border p-4"}
                >
                  <View className="min-w-0 gap-1">
                    <Text className="text-sm font-medium" numberOfLines={1}>
                      {deviceLabel}
                    </Text>
                    <Text className="text-xs leading-5 text-muted-foreground">
                      {ipAddress ? ipAddress + " • " : ""}
                      {t("sessions.expiresAt", {
                        date: dateFormatter.format(new Date(session.expiresAt)),
                      })}
                    </Text>
                  </View>
                  <View className="flex-row flex-wrap items-center gap-2">
                    {isCurrent ? (
                      <Badge variant="secondary">
                        <Text>{t("sessions.current")}</Text>
                      </Badge>
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={isCurrent || isRevoking}
                      onPress={() => model.revokeSession(session.id)}
                    >
                      <Text>{isRevoking ? t("sessions.revoking") : t("sessions.revoke")}</Text>
                    </Button>
                  </View>
                </View>
              );
            })}
          </View>
        )}
      </CardContent>
    </Card>
  );
}
