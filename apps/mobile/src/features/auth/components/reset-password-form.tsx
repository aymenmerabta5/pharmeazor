import type * as React from "react";
import { View } from "react-native";
import { Link } from "expo-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useSurfaceTranslations } from "@/lib/translations";
import { AuthFrame } from "./auth-frame";
import { AuthBackLink } from "./auth-links";
import { NativeFormField as AuthTextField } from "@/components/form-fields/native-field";
import type { ResetPasswordFormState } from "../types";

export function ResetPasswordForm({ state }: { state: ResetPasswordFormState }): React.JSX.Element {
  const t = useSurfaceTranslations("recovery");
  const { form } = state;
  return (
    <AuthFrame
      variant="plain"
      title={t("resetPassword.title")}
      description={t("resetPassword.description")}
      backLabel={t("resetPassword.backHome")}
      footer={<AuthBackLink href="/auth/sign-in" label={t("resetPassword.backSignIn")} />}
    >
      {state.error ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      {!state.token ? (
        <Link href="/auth/forgot-password" asChild>
          <Button className="h-11 w-full rounded-xl">{t("resetPassword.requestNewLink")}</Button>
        </Link>
      ) : (
        <form.Subscribe selector={(value) => value.isSubmitting}>
          {(pending) => (
            <View className="gap-5">
              <View className="gap-4">
                <form.Field name="newPassword">
                  {(field) => (
                    <AuthTextField
                      label={t("resetPassword.newPasswordLabel")}
                      value={field.state.value}
                      onChange={field.handleChange}
                      onBlur={field.handleBlur}
                      errors={field.state.meta.errors}
                      disabled={pending}
                      secureTextEntry
                      maxLength={64}
                      inputClassName="h-11 rounded-md px-3 text-sm"
                    />
                  )}
                </form.Field>
                <form.Field name="confirmPassword">
                  {(field) => (
                    <AuthTextField
                      label={t("resetPassword.confirmPasswordLabel")}
                      value={field.state.value}
                      onChange={field.handleChange}
                      onBlur={field.handleBlur}
                      errors={field.state.meta.errors}
                      disabled={pending}
                      secureTextEntry
                      maxLength={64}
                      inputClassName="h-11 rounded-md px-3 text-sm"
                    />
                  )}
                </form.Field>
              </View>
              <Button
                className="h-11 w-full rounded-xl"
                disabled={pending}
                onPress={() => void form.handleSubmit()}
              >
                {t("resetPassword.submit")}
              </Button>
            </View>
          )}
        </form.Subscribe>
      )}
    </AuthFrame>
  );
}
