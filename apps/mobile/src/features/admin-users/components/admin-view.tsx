import * as React from "react";
import { ScrollView, View, type TextInput } from "react-native";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTranslations } from "@/lib/i18n";
import { useSurfaceTranslations } from "@/lib/translations";
import type { AdminScreenState } from "../screen";
import { useAdminPaymentsHandoff } from "../use-admin-payments-handoff";
import { AdminAccessCard } from "./admin-access-card";
import { AdminSkeleton } from "./admin-skeleton";
import { AdminUsersCard } from "./admin-users-card";
import { AdminCreateCard } from "./create-card";

const LOAD_MORE_DISTANCE = 400;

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
  const { identity, users, operations } = state;
  const createNameInput = React.useRef<TextInput>(null);
  const paymentsHandoff = useAdminPaymentsHandoff();
  const { sessionPending, hasSession, applicationPending, isAdmin } = identity;
  const { error } = operations;
  const loadMore = React.useCallback(() => {
    if (!users.hasNextPage || users.isFetchingNextPage) return;
    void users.fetchNextPage();
  }, [users.fetchNextPage, users.hasNextPage, users.isFetchingNextPage]);
  if (sessionPending || (hasSession && applicationPending)) return <AdminSkeleton />;
  if (identity.error) {
    return (
      <View className="flex-1 items-center justify-center bg-background p-6">
        <Alert accessibilityRole="alert" variant="destructive" className="w-full max-w-md">
          <AlertTitle>{t("list.loadErrorTitle")}</AlertTitle>
          <AlertDescription>{t("errors.requestFailed")}</AlertDescription>
          <Button
            className="mt-3 self-start"
            size="sm"
            variant="outline"
            onPress={() => void identity.retry()}
          >
            <Text>{t("list.retry")}</Text>
          </Button>
        </Alert>
      </View>
    );
  }
  if (!isAdmin) return <AdminAccessCard />;

  const updateError = error?.source === "update" ? error : null;
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="w-full max-w-[960px] self-center gap-3 p-5"
      keyboardShouldPersistTaps="handled"
      scrollEventThrottle={200}
      onScroll={(event) => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        if (contentOffset.y + layoutMeasurement.height >= contentSize.height - LOAD_MORE_DISTANCE)
          loadMore();
      }}
    >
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
            <Button
              variant="outline"
              size="sm"
              disabled={paymentsHandoff.pending}
              onPress={paymentsHandoff.open}
            >
              <Text>{billing("manualQueue")}</Text>
            </Button>
            {paymentsHandoff.error ? (
              <Text accessibilityRole="alert" className="text-xs text-destructive">
                {billing("manualWebUnavailable")}
              </Text>
            ) : null}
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
        <AdminUsersCard state={state} nameInputRef={createNameInput} />
        {users.isFetchingNextPage ? (
          <Text
            accessibilityLiveRegion="polite"
            className="py-2 text-center text-sm text-muted-foreground"
          >
            {t("table.loading")}
          </Text>
        ) : null}
      </View>
    </ScrollView>
  );
}
