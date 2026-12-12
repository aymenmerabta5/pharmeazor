"use client";
import * as React from "react";
import { View } from "react-native";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { usePlatformI18n } from "@/lib/i18n";
import { useSurfaceTranslations } from "@/lib/translations";
import { passkeyDeviceLabelKey, passkeyDisplayName, type PasskeySummary } from "../model";
import type { PasskeyEditor } from "../use-passkey-management";
import { PasskeyDeleteDialog } from "./passkey-delete-dialog";
import { SettingsField, SettingsFeedback } from "./settings-field";

/** One registered passkey: its device facts, its rename field, and delete. */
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
        <PasskeyDeleteDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          pending={model.pending}
          passkeyName={passkeyName}
          onConfirm={() => {
            setConfirmDelete(false);
            void model.remove();
          }}
        />
        <SettingsFeedback error={model.error} success={model.success ?? undefined} />
      </View>
    </View>
  );
}
