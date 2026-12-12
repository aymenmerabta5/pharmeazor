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
import type { SignInFormState } from "../types";

export function SignInForm({
  state,
  resetSuccess = false,
}: {
  state: SignInFormState;
  resetSuccess?: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  const { methods, form, captcha } = state;
  const error = state.error ?? methods.error;
  return (
    <AuthFrame
      title={t("signIn.title")}
      description={t("signIn.description")}
      backLabel={t("signIn.backHome")}
      note={t("signIn.securityNote")}
      footer={
        <View className="gap-3">
          <View className="flex-row flex-wrap items-center justify-between gap-3">
            <AuthTextLink href="/auth/forgot-password" label={t("signIn.forgotPassword")} />
            <AuthTextLink
              href="/auth/sign-up"
              label={t("signIn.createAccountLink")}
              tone="primary"
            />
          </View>
          <View className="flex-row flex-wrap items-center gap-4">
            <AuthTextLink href="/auth/magic-link" label={t("signIn.magicLink")} />
            <AuthTextLink href="/auth/verify-email" label={t("signIn.verifyEmail")} />
          </View>
        </View>
      }
    >
      {resetSuccess ? (
        <Alert accessibilityRole="alert">
          <AlertDescription>{t("signIn.resetSuccess")}</AlertDescription>
        </Alert>
      ) : null}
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
                  <Text>{t("signIn.oauthGoogle")}</Text>
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1 rounded-xl px-4"
                  textClassName="font-medium"
                  disabled={pending || methods.pending}
                  onPress={() => void methods.onOAuth("apple")}
                >
                  <Text>{t("signIn.oauthApple")}</Text>
                </Button>
                <Button
                  variant="outline"
                  className="h-11 flex-1 rounded-xl px-4"
                  textClassName="font-medium"
                  disabled={pending || methods.pending}
                  onPress={() => void methods.onOAuth("github")}
                >
                  <Text>{t("signIn.oauthGitHub")}</Text>
                </Button>
              </View>
              <View className="flex-row items-center gap-3 py-1">
                <View className="h-px flex-1 bg-border" />
                <Text className="text-xs font-medium uppercase tracking-[0.14em] text-muted-foreground">
                  {t("signIn.or")}
                </Text>
                <View className="h-px flex-1 bg-border" />
              </View>
              <Button
                variant="outline"
                className="h-11 w-full rounded-xl px-4"
                textClassName="font-medium"
                disabled={pending || methods.pending}
                onPress={() => void methods.onPasskey()}
              >
                <Text>
                  {methods.passkeyPending ? t("signIn.passkeyPending") : t("signIn.passkey")}
                </Text>
              </Button>
            </View>
            <View className="gap-4">
              <form.Field name="email">
                {(input) => (
                  <AuthTextField
                    label={t("signIn.emailLabel")}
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
                  <AuthTextField
                    label={t("signIn.passwordLabel")}
                    value={input.state.value}
                    onChange={input.handleChange}
                    onBlur={input.handleBlur}
                    errors={input.state.meta.errors}
                    disabled={pending || methods.pending}
                    secureTextEntry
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
              <Text>{t("signIn.submit")}</Text>
            </Button>
          </View>
        )}
      </form.Subscribe>
    </AuthFrame>
  );
}
