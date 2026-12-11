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

/**
 * The shared email delivery form behind the magic-link and verify-email
 * screens; only the copy differs, so the caller supplies the title and
 * description from its own catalog entries.
 */
export function EmailFlowForm({
  state,
  title,
  description,
}: {
  state: EmailFlowFormState;
  title: string;
  description: string;
}): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  const { form } = state;
  return (
    <AuthFrame
      variant="plain"
      kicker={t("emailFlow.kicker")}
      title={title}
      description={description}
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
