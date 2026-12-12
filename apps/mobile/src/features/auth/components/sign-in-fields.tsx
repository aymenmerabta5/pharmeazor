import type * as React from "react";
import { View } from "react-native";
import { useSurfaceTranslations } from "@/lib/translations";
import { NativeFormField as AuthTextField } from "@/components/form-fields/native-field";
import { PasswordField } from "@/components/form-fields/password-field";
import type { SignInFormState } from "../types";

/** The email and password credential fields, under the provider buttons. */
export function SignInFields({
  form,
  disabled,
}: {
  form: SignInFormState["form"];
  disabled: boolean;
}): React.JSX.Element {
  const t = useSurfaceTranslations("auth");
  return (
    <View className="gap-4">
      <form.Field name="email">
        {(input) => (
          <AuthTextField
            label={t("signIn.emailLabel")}
            value={input.state.value}
            onChange={input.handleChange}
            onBlur={input.handleBlur}
            errors={input.state.meta.errors}
            disabled={disabled}
            keyboardType="email-address"
            autoCapitalize="none"
          />
        )}
      </form.Field>
      <form.Field name="password">
        {(input) => (
          <PasswordField
            label={t("signIn.passwordLabel")}
            value={input.state.value}
            onChange={input.handleChange}
            onBlur={input.handleBlur}
            errors={input.state.meta.errors}
            disabled={disabled}
            maxLength={64}
          />
        )}
      </form.Field>
    </View>
  );
}
