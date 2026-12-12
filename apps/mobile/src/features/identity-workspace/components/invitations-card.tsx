import type * as React from "react";
import { View } from "react-native";
import { NativeFormField } from "@/components/form-fields/native-field";
import { SelectField } from "@/components/form-fields/select-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import type { WorkspaceInvitations } from "../use-workspace-invitations";
import { useTranslations } from "@/lib/i18n";

export function InvitationsCard({
  model,
  loading,
}: {
  model: WorkspaceInvitations;
  loading: boolean;
}): React.JSX.Element {
  const t = useTranslations("workspace");
  const { form } = model;
  // Same options the web invite form offers: admin or member, never owner.
  const roleItems = [
    { label: t("roles.admin"), value: "admin" },
    { label: t("roles.member"), value: "member" },
  ] as const;
  const roleLabel = (role: string) =>
    role === "owner" ? t("roles.owner") : role === "admin" ? t("roles.admin") : t("roles.member");
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("invitations")}</CardTitle>
        <CardDescription>{t("invitationsDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {loading ? (
          <View className="gap-3">
            {[0, 1].map((index) => (
              <View key={index} className="gap-2 rounded-xl border border-border p-3">
                <Skeleton className="h-4 w-44" />
                <Skeleton className="h-3 w-28" />
              </View>
            ))}
          </View>
        ) : null}
        {model.canWrite ? (
          <>
            <form.Field name="email">
              {(field) => (
                <NativeFormField
                  label={t("inviteEmail")}
                  placeholder={t("inviteEmailPlaceholder")}
                  value={field.state.value}
                  onChange={field.handleChange}
                  onBlur={field.handleBlur}
                  errors={field.state.meta.errors}
                  disabled={model.pending}
                  keyboardType="email-address"
                  autoCapitalize="none"
                />
              )}
            </form.Field>
            <form.Field name="role">
              {(field) => (
                <SelectField
                  label={t("roleLabel")}
                  options={roleItems}
                  value={field.state.value}
                  onChange={(value) => field.handleChange(value as typeof field.state.value)}
                  onBlur={field.handleBlur}
                  errors={field.state.meta.errors}
                  disabled={model.pending}
                />
              )}
            </form.Field>
            <form.Subscribe selector={(state) => state.errors.length}>
              {(errors) =>
                errors ? (
                  <Text accessibilityRole="alert" className="text-destructive">
                    {t("operationError")}
                  </Text>
                ) : null
              }
            </form.Subscribe>
            <Button disabled={model.pending} onPress={() => void form.handleSubmit()}>
              <Text>{t("sendInvitation")}</Text>
            </Button>
          </>
        ) : null}
        {!model.permissions.isPending &&
        !model.permissions.hasError &&
        !model.permissions.canReadInvitations ? (
          <Text className="text-sm text-muted-foreground">{t("invitationsRestricted")}</Text>
        ) : null}
        {model.invitations.map((invitation) => (
          <View key={invitation.id} className="gap-2 rounded-xl border border-border p-3">
            <Text className="font-medium">{invitation.email}</Text>
            <Text className="text-sm text-muted-foreground">
              {roleLabel(invitation.role)} · {invitation.status}
            </Text>
            {invitation.status === "pending" ? (
              <View className="flex-row gap-2">
                {model.canAccept(invitation) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={model.pending}
                    onPress={() => model.accept(invitation)}
                  >
                    <Text>{t("accept")}</Text>
                  </Button>
                ) : null}
                {model.canCancel ? (
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={model.pending}
                    onPress={() => model.cancel(invitation)}
                  >
                    <Text>{t("cancel")}</Text>
                  </Button>
                ) : null}
              </View>
            ) : null}
          </View>
        ))}
      </CardContent>
    </Card>
  );
}
