import type * as React from "react";
import { NativeFormField } from "@/components/form-fields/native-field";
import { PasswordField } from "@/components/form-fields/password-field";
import { SelectField } from "@/components/form-fields/select-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { canCreateAdminUser } from "../model";
import type { AdminScreenState } from "../screen";
import { useTranslations } from "@/lib/i18n";

export function AdminCreateCard({
  state,
  nameInputRef,
}: {
  state: Pick<AdminScreenState, "create" | "operations">;
  nameInputRef?: React.RefObject<React.ComponentRef<typeof Input> | null>;
}): React.JSX.Element {
  const t = useTranslations("adminUsers");
  const {
    create,
    operations: { error, pending, createPending },
  } = state;
  const createError = error?.source === "create" ? error : null;
  // Same role options the web create form offers; the form's role type
  // already restricts values to this set.
  const roleOptions = [
    { label: t("roles.user"), value: "user" },
    { label: t("roles.admin"), value: "admin" },
  ] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("create.shellTitle")}</CardTitle>
        <CardDescription>{t("create.shellDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-4">
        {createError ? (
          <Alert accessibilityRole="alert" variant="destructive">
            <AlertTitle>{t("create.errorTitle")}</AlertTitle>
            <AlertDescription>{createError.message}</AlertDescription>
          </Alert>
        ) : null}
        <create.Field name="name">
          {(field) => (
            <NativeFormField
              inputRef={nameInputRef}
              label={t("create.nameLabel")}
              description={t("create.nameDescription")}
              placeholder={t("create.namePlaceholder")}
              value={field.state.value}
              onChange={field.handleChange}
              onBlur={field.handleBlur}
              errors={field.state.meta.errors}
              disabled={pending}
              autoComplete="name"
            />
          )}
        </create.Field>
        <create.Field name="email">
          {(field) => (
            <NativeFormField
              label={t("create.emailLabel")}
              description={t("create.emailDescription")}
              placeholder={t("create.emailPlaceholder")}
              value={field.state.value}
              onChange={field.handleChange}
              onBlur={field.handleBlur}
              errors={field.state.meta.errors}
              disabled={pending}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
            />
          )}
        </create.Field>
        <create.Field name="password">
          {(field) => (
            <PasswordField
              label={t("create.passwordLabel")}
              description={t("create.passwordDescription")}
              value={field.state.value}
              onChange={field.handleChange}
              onBlur={field.handleBlur}
              errors={field.state.meta.errors}
              disabled={pending}
              autoComplete="new-password"
            />
          )}
        </create.Field>
        <create.Field name="role">
          {(field) => (
            <SelectField
              label={t("create.roleLabel")}
              description={t("create.roleDescription")}
              options={roleOptions}
              value={field.state.value}
              onChange={(value) => field.handleChange(value as typeof field.state.value)}
              onBlur={field.handleBlur}
              errors={field.state.meta.errors}
              disabled={pending}
            />
          )}
        </create.Field>
        <create.Subscribe selector={(form) => form.values}>
          {(value) => (
            <Button
              isLoading={createPending}
              disabled={pending || !canCreateAdminUser(value)}
              onPress={() => void create.handleSubmit()}
            >
              <Text>{t("create.submit")}</Text>
            </Button>
          )}
        </create.Subscribe>
      </CardContent>
    </Card>
  );
}
