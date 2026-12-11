import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Text } from "@/components/ui/text";
import { canCreateAdminUser, type AdminRole } from "../model";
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
  function roleLabel(value: string): string {
    if (value === "admin" || value === "superAdmin") return t("roles.admin");
    if (value === "user") return t("roles.user");
    return value;
  }
  const {
    create,
    operations: { error, pending, createPending },
  } = state;
  const createError = error?.source === "create" ? error : null;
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
            <View className="gap-1.5">
              <Input
                ref={nameInputRef}
                value={field.state.value}
                onChangeText={field.handleChange}
                onBlur={field.handleBlur}
                placeholder={t("create.nameLabel")}
                accessibilityLabel={t("create.nameLabel")}
                autoComplete="name"
                editable={!pending}
              />
              <Text className="text-xs text-muted-foreground">{t("create.nameDescription")}</Text>
            </View>
          )}
        </create.Field>
        <create.Field name="email">
          {(field) => (
            <View className="gap-1.5">
              <Input
                value={field.state.value}
                onChangeText={field.handleChange}
                onBlur={field.handleBlur}
                keyboardType="email-address"
                autoCapitalize="none"
                autoComplete="email"
                placeholder={t("create.emailLabel")}
                accessibilityLabel={t("create.emailLabel")}
                editable={!pending}
              />
              <Text className="text-xs text-muted-foreground">{t("create.emailDescription")}</Text>
            </View>
          )}
        </create.Field>
        <create.Field name="password">
          {(field) => (
            <View className="gap-1.5">
              <Input
                value={field.state.value}
                onChangeText={field.handleChange}
                onBlur={field.handleBlur}
                secureTextEntry
                autoComplete="new-password"
                placeholder={t("create.passwordLabel")}
                accessibilityLabel={t("create.passwordLabel")}
                editable={!pending}
              />
              <Text className="text-xs text-muted-foreground">
                {t("create.passwordDescription")}
              </Text>
            </View>
          )}
        </create.Field>
        <create.Field name="role">
          {(field) => (
            <View className="gap-2">
              <Text className="text-sm font-medium">{t("create.roleLabel")}</Text>
              <Tabs
                value={field.state.value}
                onValueChange={(value) => field.handleChange(value as AdminRole)}
              >
                <TabsList className="self-start">
                  <TabsTrigger value="user" disabled={pending}>
                    {roleLabel("user")}
                  </TabsTrigger>
                  <TabsTrigger value="admin" disabled={pending}>
                    {roleLabel("admin")}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
              <Text className="text-xs text-muted-foreground">{t("create.roleDescription")}</Text>
            </View>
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
