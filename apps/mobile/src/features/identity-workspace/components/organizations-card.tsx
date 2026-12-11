import type * as React from "react";
import { View } from "react-native";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import type { WorkspaceOrganizations } from "../use-workspace-organizations";
import { useTranslations } from "@/lib/i18n";

export function OrganizationsCard({ model }: { model: WorkspaceOrganizations }): React.JSX.Element {
  const t = useTranslations("workspace");
  const { form, organizations, organizationId, pending } = model;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("organizations")}</CardTitle>
        <CardDescription>{t("organizationsDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="gap-3">
        {model.loading ? (
          <View className="gap-2">
            <Skeleton className="h-14 w-full rounded-xl" />
            <Skeleton className="h-14 w-full rounded-xl" />
          </View>
        ) : model.ready && organizations.length === 0 ? (
          <View className="gap-1 py-2">
            <Text className="text-sm font-medium">{t("noOrganizations")}</Text>
            <Text className="text-sm text-muted-foreground">{t("noOrganizationsDescription")}</Text>
          </View>
        ) : null}
        <View className="gap-2">
          {organizations.map((organization) => (
            <Button
              key={organization.id}
              accessibilityState={{ selected: organization.id === organizationId }}
              variant={organization.id === organizationId ? "secondary" : "outline"}
              onPress={() => model.select(organization.id)}
              className="h-auto min-w-0 flex-col items-start gap-1 p-3"
            >
              <Text className="max-w-full font-medium">{organization.name}</Text>
              <Text className="max-w-full text-xs text-muted-foreground">{organization.slug}</Text>
            </Button>
          ))}
        </View>
        <View className="h-px bg-border" />
        <form.Field name="name">
          {(field) => (
            <View className="gap-1">
              <Text>{t("organizationName")}</Text>
              <Input
                accessibilityLabel={t("organizationName")}
                value={field.state.value}
                onChangeText={field.handleChange}
                onBlur={field.handleBlur}
                maxLength={120}
              />
            </View>
          )}
        </form.Field>
        <form.Field name="slug">
          {(field) => (
            <View className="gap-1">
              <Text>{t("organizationSlug")}</Text>
              <Input
                accessibilityLabel={t("organizationSlug")}
                value={field.state.value}
                onChangeText={field.handleChange}
                onBlur={field.handleBlur}
                autoCapitalize="none"
                maxLength={80}
              />
            </View>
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
        <View className="flex-row flex-wrap gap-2">
          <Button disabled={pending} onPress={() => void form.handleSubmit()}>
            <Text>{t("createOrganization")}</Text>
          </Button>
          {organizationId ? (
            <Button disabled={pending} variant="outline" onPress={model.activate}>
              <Text>{t("useOrganization")}</Text>
            </Button>
          ) : null}
        </View>
      </CardContent>
    </Card>
  );
}
