import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useSurfaceTranslations } from "@/lib/translations";
import { AuthFrame } from "./auth-frame";
import { AuthTextLink } from "./auth-links";
import { AuthCaptchaField } from "./auth-captcha-field";
import { NativeFormField as AuthTextField } from "@/components/form-fields/native-field";
import type { ForgotPasswordFormState } from "../types";

export function ForgotPasswordForm({
  state,
}: {
  state: ForgotPasswordFormState;
}): React.JSX.Element {
  const t = useSurfaceTranslations("recovery");
  const { form } = state;
  return (
    <AuthFrame
      variant="plain"
      title={t("forgotPassword.title")}
      description={t("forgotPassword.description")}
      backLabel={t("forgotPassword.backHome")}
      footer={
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          <AuthTextLink href="/auth/sign-in" label={t("forgotPassword.backSignIn")} />
          <AuthTextLink href="/auth/sign-up" label={t("forgotPassword.createAccount")} />
        </View>
      }
    >
      {state.error ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      {state.success ? (
        <Alert accessibilityRole="alert">
          <AlertDescription>{t("forgotPassword.successMessage")}</AlertDescription>
        </Alert>
      ) : null}
      <form.Subscribe selector={(value) => value.isSubmitting}>
        {(pending) => (
          <View className="gap-5">
            <form.Field name="email">
              {(field) => (
                <AuthTextField
                  label={t("forgotPassword.emailLabel")}
                  value={field.state.value}
                  onChange={field.handleChange}
                  onBlur={field.handleBlur}
                  errors={field.state.meta.errors}
                  disabled={pending}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  inputClassName="h-11 rounded-md px-3 text-sm"
                />
              )}
            </form.Field>
            <AuthCaptchaField captcha={state.captcha} />
            <Button
              className="h-11 w-full rounded-xl"
              disabled={pending}
              onPress={() => void form.handleSubmit()}
            >
              {t("forgotPassword.submit")}
            </Button>
          </View>
        )}
      </form.Subscribe>
    </AuthFrame>
  );
}
