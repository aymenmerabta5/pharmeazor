import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useSurfaceTranslations } from "@/lib/translations";
import { AuthFrame } from "./auth-frame";
import { AuthTextLink } from "./auth-links";
import { AuthCaptchaField } from "./auth-captcha-field";
import { NativeFormField as AuthTextField } from "@/components/form-fields/native-field";
import { PasswordField } from "@/components/form-fields/password-field";
import type { SignUpFormState } from "../types";

export function SignUpForm({ state }: { state: SignUpFormState }): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  const { methods, form, captcha } = state;
  const error = state.error ?? methods.error;
  return (
    <AuthFrame
      title={t("signUp.title")}
      description={t("signUp.description")}
      backLabel={t("signUp.backHome")}
      footer={
        <View className="flex-row flex-wrap items-center justify-center gap-1">
          <Text className="text-sm text-muted-foreground">{t("signUp.signInPrompt")}</Text>
          <AuthTextLink
            href="/auth/sign-in"
            label={t("signUp.signInLink")}
            tone="primary"
            className="py-0"
          />
        </View>
      }
    >
      {error ? (
        <Alert accessibilityRole="alert" variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <form.Subscribe selector={(value) => value.isSubmitting}>
        {(pending) => (
          <View className="gap-5">
            <View className="gap-4">
              <View className="flex-row gap-3">
                <Button
                  variant="outline"
                  className="h-11 flex-1 rounded-xl px-4"
                  textClassName="font-medium"
                  disabled={pending || methods.pending}
                  onPress={() => void methods.onOAuth("google")}
                >
                  <Text>{t("signUp.oauthGoogle")}</Text>
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1 rounded-xl px-4"
                  textClassName="font-medium"
                  disabled={pending || methods.pending}
                  onPress={() => void methods.onOAuth("apple")}
                >
                  <Text>{t("signUp.oauthApple")}</Text>
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1 rounded-xl px-4"
                  textClassName="font-medium"
                  disabled={pending || methods.pending}
                  onPress={() => void methods.onOAuth("github")}
                >
                  <Text>{t("signUp.oauthGitHub")}</Text>
                </Button>
              </View>
              <View className="flex-row items-center gap-3 py-1">
                <View className="h-px flex-1 bg-border" />
                <Text className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                  {t("signUp.or")}
                </Text>
                <View className="h-px flex-1 bg-border" />
              </View>
            </View>
            <View className="gap-4">
              <form.Field name="name">
                {(input) => (
                  <AuthTextField
                    label={t("signUp.nameLabel")}
                    value={input.state.value}
                    onChange={input.handleChange}
                    onBlur={input.handleBlur}
                    errors={input.state.meta.errors}
                    disabled={pending || methods.pending}
                    maxLength={50}
                  />
                )}
              </form.Field>
              <form.Field name="email">
                {(input) => (
                  <AuthTextField
                    label={t("signUp.emailLabel")}
                    value={input.state.value}
                    onChange={input.handleChange}
                    onBlur={input.handleBlur}
                    errors={input.state.meta.errors}
                    disabled={pending || methods.pending}
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />
                )}
              </form.Field>
              <form.Field name="password">
                {(input) => (
                  <PasswordField
                    label={t("signUp.passwordLabel")}
                    value={input.state.value}
                    onChange={input.handleChange}
                    onBlur={input.handleBlur}
                    errors={input.state.meta.errors}
                    disabled={pending || methods.pending}
                    maxLength={64}
                  />
                )}
              </form.Field>
            </View>
            <AuthCaptchaField captcha={captcha} />
            <Button
              className="h-11 w-full rounded-xl"
              disabled={pending || methods.pending}
              onPress={() => void form.handleSubmit()}
            >
              <Text>{t("signUp.submit")}</Text>
            </Button>
            <Text className="text-xs leading-5 text-muted-foreground">
              {t("signUp.termsPrefix")} {t("signUp.securityNote")}
            </Text>
          </View>
        )}
      </form.Subscribe>
    </AuthFrame>
  );
}
