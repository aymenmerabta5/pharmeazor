"use client";
import type * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useSurfaceTranslations } from "@/lib/translations";
import type { PasskeyManagement } from "../use-passkey-management";
import { SettingsField, SettingsFeedback } from "./settings-field";

/**
 * The registration block: the new passkey's name and the register action.
 *
 * Registration runs the real native/browser WebAuthn ceremony (dev build
 * required; see passkey-ceremony). The field/action are disabled only while
 * the capability reports no ceremony support.
 */
export function PasskeyRegisterForm({ model }: { model: PasskeyManagement }): React.JSX.Element {
  const t = useSurfaceTranslations("settings");
  const { form } = model;
  return (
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
  );
}
