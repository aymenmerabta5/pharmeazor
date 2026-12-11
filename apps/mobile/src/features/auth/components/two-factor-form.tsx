import * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { useSurfaceTranslations } from "@/lib/translations";
import { AuthFrame } from "./auth-frame";
import { AuthBackLink } from "./auth-links";
import { NativeFormField as AuthTextField } from "@/components/form-fields/native-field";
import type { TwoFactorFormState } from "../types";

export function TwoFactorForm({
  state,
  totpUri,
}: {
  state: TwoFactorFormState;
  totpUri: string;
}): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  const commonT = useSurfaceTranslations("common");
  const [revealed, setRevealed] = React.useState(false);
  const { form } = state;
  return (
    <AuthFrame
      variant="plain"
      title={t("twoFactor.title")}
      description={t(
        state.useBackupCode ? "twoFactor.backupCodeDescription" : "twoFactor.description",
      )}
      backLabel={t("twoFactor.backHome")}
      note={t("twoFactor.securityNote")}
      footer={<AuthBackLink href="/auth/sign-in" label={t("twoFactor.backSignIn")} />}
    >
      <View className="flex-row flex-wrap items-center gap-2">
        <Badge variant="secondary">{t("twoFactor.badge")}</Badge>
        <Text className="text-xs leading-5 text-muted-foreground">
          {t("twoFactor.securitySummary")}
        </Text>
      </View>
      {state.error ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      {totpUri ? (
        <View className="gap-2">
          <Text className="text-sm font-medium">{t("twoFactor.setupUriLabel")}</Text>
          <Input
            accessibilityLabel={t("twoFactor.setupUriLabel")}
            value={totpUri}
            editable={false}
            secureTextEntry={!revealed}
            selectTextOnFocus={revealed}
            className="h-11 rounded-md px-3 text-sm"
          />
          <Button
            variant="ghost"
            size="sm"
            className="self-start rounded-xl"
            onPress={() => setRevealed((current) => !current)}
          >
            <Text>{revealed ? commonT("hidePassword") : commonT("showPassword")}</Text>
          </Button>
        </View>
      ) : null}
      <form.Subscribe selector={(value) => value.isSubmitting}>
        {(pending) => (
          <View className="gap-5">
            <form.Field name="code">
              {(field) => (
                <AuthTextField
                  label={t(
                    state.useBackupCode ? "twoFactor.backupCodeLabel" : "twoFactor.codeLabel",
                  )}
                  value={field.state.value}
                  onChange={(value) =>
                    field.handleChange(
                      state.useBackupCode ? value : value.replace(/[^0-9]/g, "").slice(0, 6),
                    )
                  }
                  onBlur={field.handleBlur}
                  errors={field.state.meta.errors}
                  disabled={pending}
                  keyboardType={state.useBackupCode ? "default" : "number-pad"}
                  maxLength={state.useBackupCode ? undefined : 6}
                  autoCapitalize="none"
                  inputClassName="h-11 rounded-md px-3 text-sm"
                />
              )}
            </form.Field>
            <Button
              className="h-11 w-full rounded-xl"
              disabled={pending}
              onPress={() => void form.handleSubmit()}
            >
              {t("twoFactor.submit")}
            </Button>
            {!totpUri ? (
              <Button
                variant="ghost"
                className="self-start rounded-xl"
                disabled={pending}
                onPress={state.toggleMethod}
              >
                <Text>
                  {t(
                    state.useBackupCode
                      ? "twoFactor.useAuthenticatorCode"
                      : "twoFactor.useBackupCode",
                  )}
                </Text>
              </Button>
            ) : null}
          </View>
        )}
      </form.Subscribe>
    </AuthFrame>
  );
}
