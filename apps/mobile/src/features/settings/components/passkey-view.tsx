"use client";
import * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { usePlatformI18n } from "@/lib/i18n";
import { useSurfaceTranslations } from "@/lib/translations";
import { SettingsField, SettingsFeedback } from "./settings-field";
import { passkeyDeviceLabelKey, passkeyDisplayName, type PasskeySummary } from "../model";
import type { PasskeyEditor, PasskeyManagement } from "../use-passkey-management";

export function PasskeyView({
  model,
  children,
}: {
  model: PasskeyManagement;
  children: React.ReactNode;
}): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const common = useSurfaceTranslations("common");
  const { form } = model;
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
        {/*
          Registration runs the real native/browser WebAuthn ceremony
          (dev build required; see passkey-ceremony). The field/action are
          disabled only while the capability reports no ceremony support.
        */}
        <View className="gap-3">
          <form.Field name="name">
            {(field) => (
              <SettingsField
                field={field}
                label={t("passkeys.namePlaceholder")}
                placeholder={t("passkeys.namePlaceholder")}
                maxLength={64}
                disabled={!model.registrationSupported}
              />
            )}
          </form.Field>
          <form.Subscribe selector={(state) => [state.isSubmitting] as const}>
            {([pending]) => (
              <Button
                disabled={!model.registrationSupported || pending}
                onPress={() => void form.handleSubmit()}
              >
                <Text>{pending ? t("passkeys.registering") : t("passkeys.register")}</Text>
              </Button>
            )}
          </form.Subscribe>
          <SettingsFeedback success={model.success ?? undefined} />
        </View>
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

export function PasskeyRowView({
  model,
  passkey,
  first = false,
}: {
  model: PasskeyEditor;
  passkey: PasskeySummary;
  first?: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const common = useSurfaceTranslations("common");
  const { locale } = usePlatformI18n();
  const dateFormatter = React.useMemo(
    () => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }),
    [locale],
  );
  const { form } = model;
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const passkeyName = passkeyDisplayName(passkey, t("passkeys.unnamed"));
  const deviceLabelKey = passkeyDeviceLabelKey(passkey);
  const deviceLabel =
    deviceLabelKey === "backedUp"
      ? t("passkeys.backedUp")
      : deviceLabelKey === "deviceBound"
        ? t("passkeys.deviceBound")
        : deviceLabelKey === "backupEligible"
          ? t("passkeys.backupEligible")
          : t("passkeys.unknownDevice");
  return (
    <View className={first ? "gap-3 p-4" : "gap-3 border-t border-border p-4"}>
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-sm font-medium" numberOfLines={1}>
            {passkeyName}
          </Text>
          <Text className="text-xs leading-5 text-muted-foreground">
            {t("passkeys.createdAt", {
              date: dateFormatter.format(new Date(passkey.createdAt)),
            })}
          </Text>
        </View>
        <Badge variant="outline">
          <Text>{deviceLabel}</Text>
        </Badge>
      </View>
      <View className="gap-3">
        <form.Field name="name">
          {(field) => (
            <SettingsField field={field} label={t("passkeys.renameLabel")} maxLength={64} />
          )}
        </form.Field>
        <View className="flex-row flex-wrap items-center gap-2">
          <form.Subscribe selector={(state) => [state.isSubmitting] as const}>
            {([submitting]) => (
              <Button
                size="sm"
                variant="outline"
                disabled={model.pending || submitting}
                onPress={() => void form.handleSubmit()}
              >
                <Text>{t("passkeys.rename")}</Text>
              </Button>
            )}
          </form.Subscribe>
          <Button
            size="sm"
            variant="destructive"
            disabled={model.pending}
            onPress={() => setConfirmDelete(true)}
          >
            <Text>{t("passkeys.delete")}</Text>
          </Button>
        </View>
        <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
          <DialogContent accessibilityLabel={t("passkeys.delete")} className="gap-4">
            <DialogHeader>
              <DialogTitle>{t("passkeys.delete")}</DialogTitle>
              <DialogDescription>{passkeyName}</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="destructive"
                disabled={model.pending}
                onPress={() => {
                  setConfirmDelete(false);
                  void model.remove();
                }}
              >
                <Text>{t("passkeys.delete")}</Text>
              </Button>
              <Button
                variant="outline"
                disabled={model.pending}
                onPress={() => setConfirmDelete(false)}
              >
                <Text>{common("cancel")}</Text>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        <SettingsFeedback error={model.error} success={model.success ?? undefined} />
      </View>
    </View>
  );
}
