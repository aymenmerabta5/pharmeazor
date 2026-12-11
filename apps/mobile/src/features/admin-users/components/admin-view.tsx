import * as React from "react";
import { FlatList, View, type ListRenderItemInfo, type TextInput } from "react-native";
import { Link } from "expo-router";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { useSurfaceTranslations } from "@/lib/translations";

import type { AdminUser } from "../model";
import type { AdminScreenState } from "../screen";
import { AdminSkeleton } from "./admin-skeleton";
import { AdminCreateCard } from "./create-card";
import { AdminUserCard } from "./user-card";

function formatCount(
  translate: ReturnType<typeof useTranslations<"adminUsers">>,
  count: number,
  exact: boolean,
): string {
  const displayCount = exact ? String(count) : count + "+";
  return translate(count === 1 && exact ? "counts.accountOne" : "counts.accountMany", {
    count: displayCount,
  });
}

export function AdminView({ state }: { state: AdminScreenState }): React.JSX.Element {
  const t = useTranslations("adminUsers");
  const billing = useSurfaceTranslations("billing");
  const { identity, users, search, operations } = state;
  const createNameInput = React.useRef<TextInput>(null);
  const { sessionPending, hasSession, applicationPending, isAdmin } = identity;
  const { pending, error } = operations;
  const loadMore = React.useCallback(() => {
    if (!users.hasNextPage || users.isFetchingNextPage) return;
    void users.fetchNextPage();
  }, [users.fetchNextPage, users.hasNextPage, users.isFetchingNextPage]);
  const renderUser = React.useCallback(
    ({ item }: ListRenderItemInfo<AdminUser>) => (
      <AdminUserCard user={item} pending={pending} operations={operations} />
    ),
    [operations, pending],
  );
  if (sessionPending || (hasSession && applicationPending)) return <AdminSkeleton />;
  if (!isAdmin)
    return (
      <View className="flex-1 items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="text-center">{t("native.accessRequired")}</CardTitle>
            <Text className="text-center text-sm leading-6 text-muted-foreground">
              {t("native.accessDescription")}
            </Text>
          </CardHeader>
        </Card>
      </View>
    );

  const updateError = error?.source === "update" ? error : null;
  return (
    <FlatList
      className="flex-1 bg-background"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="w-full max-w-[960px] self-center gap-3 p-5"
      data={users.users}
      keyExtractor={(user) => user.id}
      renderItem={renderUser}
      onEndReached={loadMore}
      onEndReachedThreshold={0.4}
      ListHeaderComponent={
        <View className="gap-5">
          <View className="gap-2">
            <Text className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">
              {t("native.kicker")}
            </Text>
            <Text accessibilityRole="header" className="text-2xl font-semibold tracking-tight">
              {t("list.title")}
            </Text>
            <Text className="text-sm leading-6 text-muted-foreground">
              {t("list.description")}
              {users.total !== undefined
                ? " " + formatCount(t, users.total, !users.hasNextPage)
                : null}
            </Text>
            <View className="flex-row flex-wrap items-center gap-2 pt-1">
              <Link href="/billing" asChild>
                <Button variant="outline" size="sm">
                  <Text>{billing("manualQueue")}</Text>
                </Button>
              </Link>
            </View>
          </View>
          {updateError ? (
            <Alert accessibilityRole="alert" variant="destructive">
              <AlertTitle>{t("list.saveErrorTitle")}</AlertTitle>
              <AlertDescription>{updateError.message}</AlertDescription>
              <Button
                className="mt-3 self-start"
                size="sm"
                variant="outline"
                onPress={operations.clearError}
              >
                <Text>{t("list.dismiss")}</Text>
              </Button>
            </Alert>
          ) : null}
          <AdminCreateCard state={state} nameInputRef={createNameInput} />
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
                    <Text className="text-xs text-muted-foreground">
                      {t("filters.description")}
                    </Text>
                    {users.isFetching && !users.isFetchingNextPage ? (
                      <Text
                        accessibilityLiveRegion="polite"
                        className="text-xs text-muted-foreground"
                      >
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
              {users.isPending ? (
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
              ) : null}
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
                          searchValue
                            ? search.setFieldValue("search", "")
                            : createNameInput.current?.focus()
                        }
                      >
                        <Text>{t(searchValue ? "list.clearSearch" : "list.create")}</Text>
                      </Button>
                    </View>
                  )}
                </search.Subscribe>
              ) : null}
            </CardContent>
          </Card>
        </View>
      }
      ListFooterComponent={
        users.isFetchingNextPage ? (
          <Text
            accessibilityLiveRegion="polite"
            className="py-2 text-center text-sm text-muted-foreground"
          >
            {t("table.loading")}
          </Text>
        ) : null
      }
    />
  );
}
