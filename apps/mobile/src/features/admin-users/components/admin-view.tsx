import * as React from "react";
import { FlatList, View, type ListRenderItemInfo } from "react-native";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";

import type { AdminUser } from "../model";
import type { AdminScreenState } from "../screen";
import { AdminSkeleton } from "./admin-skeleton";
import { AdminCreateCard } from "./create-card";
import { AdminUserCard } from "./user-card";

export function AdminView({ state }: { state: AdminScreenState }): React.JSX.Element {
  const t = useTranslations("adminUsers");
  const { identity, users, search, operations } = state;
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
      <View className="flex-1 items-center justify-center gap-3 bg-background p-6">
        <Text className="text-2xl font-bold">{t("native.accessRequired")}</Text>
        <Text className="text-center text-sm text-muted-foreground">
          {t("native.accessDescription")}
        </Text>
      </View>
    );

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
          <View className="gap-1">
            <Text className="text-xs font-semibold uppercase tracking-widest text-primary">
              {t("native.kicker")}
            </Text>
            <Text className="text-3xl font-bold tracking-tight">{t("list.title")}</Text>
            <Text className="text-sm text-muted-foreground">{t("list.description")}</Text>
          </View>
          {error ? (
            <Alert accessibilityRole="alert" variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <AdminCreateCard state={state} />
          <Card>
            <CardHeader>
              <View className="flex-row items-center justify-between">
                <CardTitle>{t("native.users")}</CardTitle>
                {users.total !== undefined ? (
                  <Badge>
                    <Text>{users.total}</Text>
                  </Badge>
                ) : null}
              </View>
              <CardDescription>{t("filters.description")}</CardDescription>
            </CardHeader>
            <CardContent className="gap-3">
              <search.Field name="search">
                {(field) => (
                  <Input
                    value={field.state.value}
                    onChangeText={field.handleChange}
                    placeholder={t("filters.placeholder")}
                  />
                )}
              </search.Field>
              {users.error ? (
                <Alert accessibilityRole="alert" variant="destructive">
                  <AlertTitle>{t("list.loadErrorTitle")}</AlertTitle>
                  <AlertDescription>{t("errors.requestFailed")}</AlertDescription>
                </Alert>
              ) : null}
              {users.isPending ? (
                <View className="gap-3">
                  {[0, 1, 2].map((index) => (
                    <View key={index} className="gap-2 rounded-xl border border-border p-3">
                      <View className="flex-row items-start justify-between gap-3">
                        <View className="flex-1 gap-1.5">
                          <Skeleton className="h-4 w-32" />
                          <Skeleton className="h-3 w-48" />
                        </View>
                        <Skeleton className="h-6 w-16 rounded-full" />
                      </View>
                      <View className="flex-row gap-2">
                        <Skeleton className="size-9 rounded-full" />
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}
              {users.users.length === 0 && !users.isPending && !users.error ? (
                <Text className="text-sm text-muted-foreground">{t("list.emptyTitle")}</Text>
              ) : null}
            </CardContent>
          </Card>
        </View>
      }
      ListFooterComponent={
        users.isFetchingNextPage ? (
          <Text className="py-2 text-center text-sm text-muted-foreground">
            {t("table.loading")}
          </Text>
        ) : null
      }
    />
  );
}
