import * as React from "react";
import { View, type TextInput } from "react-native";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import type { AdminScreenState } from "../screen";
import { AdminUserCard } from "./user-card";

/** The user directory: search, load states and the empty result. */
export function AdminUsersCard({
  state,
  nameInputRef,
}: {
  state: AdminScreenState;
  nameInputRef: React.RefObject<TextInput | null>;
}): React.JSX.Element {
  const t = useTranslations("adminUsers");
  const { users, search, operations } = state;
  return (
    <Card>
      <CardHeader>
        <View className="flex-row items-center justify-between gap-3">
          <CardTitle>{t("native.users")}</CardTitle>
          {users.total !== undefined ? (
            <Badge variant="secondary">
              <Text>{users.total}</Text>
            </Badge>
          ) : null}
        </View>
      </CardHeader>
      <CardContent className="gap-3">
        <search.Field name="search">
          {(field) => (
            <View className="gap-2">
              <Text className="text-sm font-medium">{t("filters.label")}</Text>
              <View className="flex-row items-center gap-2">
                <Input
                  className="flex-1"
                  value={field.state.value}
                  onChangeText={field.handleChange}
                  onBlur={field.handleBlur}
                  placeholder={t("filters.placeholder")}
                  returnKeyType="search"
                  autoComplete="off"
                  accessibilityLabel={t("filters.label")}
                />
                {field.state.value ? (
                  <Button size="sm" variant="ghost" onPress={() => field.handleChange("")}>
                    <Text>{t("filters.clear")}</Text>
                  </Button>
                ) : null}
              </View>
              <Text className="text-xs text-muted-foreground">{t("filters.description")}</Text>
              {users.isFetching && !users.isFetchingNextPage ? (
                <Text accessibilityLiveRegion="polite" className="text-xs text-muted-foreground">
                  {t("filters.updating")}
                </Text>
              ) : null}
            </View>
          )}
        </search.Field>
        {users.error ? (
          <Alert accessibilityRole="alert" variant="destructive">
            <AlertTitle>{t("list.loadErrorTitle")}</AlertTitle>
            <AlertDescription>{t("errors.requestFailed")}</AlertDescription>
            <Button
              className="mt-3 self-start"
              size="sm"
              variant="outline"
              onPress={() => void users.refetch()}
            >
              <Text>{t("list.retry")}</Text>
            </Button>
          </Alert>
        ) : null}
        {users.isPending ? <AdminUsersPending /> : null}
        {users.users.length === 0 && !users.isPending && !users.error ? (
          <search.Subscribe selector={(form) => form.values.search}>
            {(searchValue) => (
              <View className="items-center gap-2 rounded-2xl border border-dashed border-border p-6">
                <Text className="text-center text-sm font-medium">
                  {t(searchValue ? "list.emptySearchTitle" : "list.emptyTitle")}
                </Text>
                <Text className="text-center text-xs leading-5 text-muted-foreground">
                  {t(searchValue ? "list.emptySearchDescription" : "list.emptyDescription")}
                </Text>
                <Button
                  className="mt-1"
                  size="sm"
                  variant="outline"
                  onPress={() =>
                    searchValue ? search.setFieldValue("search", "") : nameInputRef.current?.focus()
                  }
                >
                  <Text>{t(searchValue ? "list.clearSearch" : "list.create")}</Text>
                </Button>
              </View>
            )}
          </search.Subscribe>
        ) : null}
        {users.users.map((user) => (
          <AdminUserCard
            key={user.id}
            user={user}
            pending={operations.pending}
            operations={operations}
          />
        ))}
      </CardContent>
    </Card>
  );
}

function AdminUsersPending(): React.JSX.Element {
  return (
    <View className="gap-3">
      {[0, 1, 2].map((index) => (
        <View key={index} className="gap-2 rounded-2xl border border-border/80 p-4">
          <View className="flex-row items-start justify-between gap-3">
            <View className="flex-1 gap-1.5">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-48" />
            </View>
            <Skeleton className="h-6 w-16 rounded-full" />
          </View>
          <View className="flex-row justify-end">
            <Skeleton className="size-11 rounded-full" />
          </View>
        </View>
      ))}
    </View>
  );
}
