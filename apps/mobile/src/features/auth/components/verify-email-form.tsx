import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useSurfaceTranslations } from "@/lib/translations";
import { AuthFrame } from "./auth-frame";
import { AuthTextLink } from "./auth-links";
import { AuthCaptchaField } from "./auth-captcha-field";
import { NativeFormField as AuthTextField } from "@/components/form-fields/native-field";
import type { EmailFlowFormState } from "../types";

export function EmailFlowForm({ state }: { state: EmailFlowFormState }): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  const { form } = state;
  return (
    <AuthFrame
      variant="plain"
      kicker={t("emailFlow.kicker")}
      title={t("emailFlow.verifyEmail.title")}
      description={t("emailFlow.verifyEmail.description")}
      footer={<AuthTextLink href="/auth/sign-in" label={t("emailFlow.backSignIn")} />}
    >
      {state.error ? (
        <Alert variant="destructive" accessibilityRole="alert">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      ) : null}
      {state.sent ? (
        <Alert accessibilityRole="alert">
          <AlertDescription>{t("emailFlow.success")}</AlertDescription>
        </Alert>
      ) : null}
      <form.Subscribe selector={(value) => value.isSubmitting}>
        {(pending) => (
          <View className="gap-5">
            <form.Field name="email">
              {(field) => (
                <AuthTextField
                  label={t("emailFlow.emailLabel")}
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
              {t("emailFlow.sendLink")}
            </Button>
          </View>
        )}
      </form.Subscribe>
    </AuthFrame>
  );
}
