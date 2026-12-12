import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useSurfaceTranslations } from "@/lib/translations";
import type { SignInFormState } from "../types";
import { AuthFrame } from "./auth-frame";
import { AuthTextLink } from "./auth-links";
import { AuthCaptchaField } from "./auth-captcha-field";
import { SignInMethods } from "./sign-in-methods";
import { SignInFields } from "./sign-in-fields";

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
          {state.needsVerification ? (
            <AuthTextLink
              href="/auth/verify-email"
              label={t("signIn.verifyEmail")}
              tone="primary"
            />
          ) : null}
        </Alert>
      ) : null}
      <form.Subscribe selector={(value) => value.isSubmitting}>
        {(pending) => (
          <View className="gap-5">
            <SignInMethods methods={methods} pending={pending} />
            <SignInFields form={form} disabled={pending || methods.pending} />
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
