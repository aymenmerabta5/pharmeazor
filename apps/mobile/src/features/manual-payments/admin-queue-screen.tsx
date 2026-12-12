import * as React from "react";
import { ScrollView, View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useTranslations } from "@/lib/i18n";
import { ManualReviewRow } from "./payment-review";
import { useAdminQueue } from "./use-admin-queue";

/**
 * The administrator's transfer review queue.
 *
 * Approving a receipt credits the wallet inside the review transaction, so
 * this view is the whole manual fulfilment path: no second grant step exists
 * to forget. The customer spends the balance on a plan afterwards. The queue
 * refreshes itself, so the only control left is the account filter.
 */
export function ManualAdminQueueScreen(): React.JSX.Element {
  const t = useTranslations("billing");
  const common = useTranslations("common");
  const { summary, queue, canReview, query, setQuery, items, searchActive, loading } =
    useAdminQueue();

  return (
    <ScrollView
      className="flex-1 bg-background"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerClassName="w-full max-w-[960px] self-center gap-3 p-5"
      keyboardShouldPersistTaps="handled"
    >
      <Card>
        <CardHeader>
          <CardTitle>{t("manualQueue")}</CardTitle>
          <CardDescription>{t("manualQueueDescription")}</CardDescription>
        </CardHeader>
        <CardContent className="gap-4">
          {summary.error || queue.error ? (
            <Alert variant="destructive" accessibilityRole="alert">
              <AlertDescription>{t("manualQueueFailed")}</AlertDescription>
            </Alert>
          ) : null}
          {loading ? (
            <View className="gap-3" accessibilityLabel={t("manualQueueLoading")}>
              <Skeleton className="h-48 w-full" />
            </View>
          ) : null}
          {summary.data && !canReview ? (
            <Alert>
              <AlertDescription>{t("manualQueueHelp")}</AlertDescription>
            </Alert>
          ) : null}
          {queue.data ? (
            <>
              {queue.data.items.length > 0 ? (
                <Input
                  value={query}
                  onChangeText={setQuery}
                  placeholder={common("search")}
                  accessibilityLabel={common("search")}
                  autoComplete="off"
                  returnKeyType="search"
                  className="max-w-sm"
                />
              ) : null}
              {items.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>
                      {searchActive ? common("noResults") : t("manualQueueEmpty")}
                    </EmptyTitle>
                    {searchActive ? null : (
                      <EmptyDescription>{t("manualQueueEmptyHelp")}</EmptyDescription>
                    )}
                  </EmptyHeader>
                </Empty>
              ) : (
                <View className="divide-y divide-border/70">
                  {items.map((item) => (
                    <ManualReviewRow key={item.id} item={item} />
                  ))}
                </View>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>
    </ScrollView>
  );
}
