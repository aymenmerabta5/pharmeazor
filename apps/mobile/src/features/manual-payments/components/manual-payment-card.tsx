import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type {
  ManualSummary,
  ManualPayment,
  ManualPaymentCopy,
  ManualPaymentFormState,
} from "../types";
import { money } from "./format";
import { ManualHistoryPending } from "./manual-payment-pending";
import { ManualSummaryCard } from "./manual-summary-card";
import { ManualTopupForm } from "./manual-topup-form";

export interface ManualPaymentCardProps {
  readonly copy: ManualPaymentCopy;
  readonly locale: string;
  readonly summary?: ManualSummary;
  readonly items?: readonly ManualPayment[];
  readonly summaryPending: boolean;
  readonly historyPending: boolean;
  readonly readError: boolean;
  readonly historyError: boolean;
  readonly refreshDisabled: boolean;
  readonly showBalance?: boolean;
  readonly form: ManualPaymentFormState;
  readonly onRefresh: () => void;
  readonly renderReceipt: (id: string) => React.ReactNode;
}

export function ManualPaymentCard({
  copy,
  locale,
  summary,
  items,
  summaryPending,
  historyPending,
  readError,
  historyError,
  refreshDisabled,
  showBalance = true,
  form,
  onRefresh,
  renderReceipt,
}: ManualPaymentCardProps): React.JSX.Element {
  // One top-up may wait for review at a time: while one is pending the form
  // is replaced by a notice, because the server rejects a second submission
  // until an administrator decides on the first.
  const pendingTopup = items?.find((item) => item.status === "pending");
  return (
    <View className="gap-5">
      <ManualSummaryCard
        copy={copy}
        locale={locale}
        summary={summary}
        summaryPending={summaryPending}
        readError={readError}
        showBalance={showBalance}
      />

      {pendingTopup ? (
        <Alert accessibilityRole="alert">
          <AlertDescription>
            {copy.pendingTopup(money(pendingTopup.amountMinor, locale))}
          </AlertDescription>
        </Alert>
      ) : summary?.enabled ? (
        <ManualTopupForm copy={copy} locale={locale} state={form} />
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{copy.history}</CardTitle>
        </CardHeader>
        <CardContent className="gap-3">
          {historyPending ? (
            <ManualHistoryPending />
          ) : items?.length === 0 && !historyError ? (
            <View className="rounded-xl border border-dashed border-border px-4 py-5">
              <Text className="text-sm font-medium text-foreground">{copy.empty}</Text>
            </View>
          ) : (
            <View className="divide-y divide-border/70">
              {items?.map((item) => (
                <View key={item.id} className="gap-2 py-3 first:pt-0 last:pb-0">
                  <View className="flex-row flex-wrap items-center justify-between gap-2">
                    <Text className="text-base font-medium tabular-nums">
                      {money(item.amountMinor, locale)}
                    </Text>
                    <Badge
                      variant={
                        item.status === "rejected"
                          ? "destructive"
                          : item.status === "approved"
                            ? "secondary"
                            : "outline"
                      }
                    >
                      <Text>
                        {item.status === "approved"
                          ? copy.approved
                          : item.status === "rejected"
                            ? copy.rejected
                            : copy.pending}
                      </Text>
                    </Badge>
                  </View>
                  <View
                    accessible
                    accessibilityLabel={
                      item.method + " · " + new Date(item.createdAt).toLocaleDateString(locale)
                    }
                    style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline" }}
                  >
                    <Text
                      accessible={false}
                      className="text-sm text-muted-foreground"
                      style={{ flexShrink: 1, maxWidth: "100%" }}
                    >
                      {item.method}
                    </Text>
                    <Text accessible={false} className="text-sm text-muted-foreground">
                      {" · "}
                    </Text>
                    <Text
                      accessible={false}
                      className="text-sm text-muted-foreground"
                      style={{ flexShrink: 1, maxWidth: "100%" }}
                    >
                      {new Date(item.createdAt).toLocaleDateString(locale)}
                    </Text>
                  </View>
                  {item.reference ? (
                    <Text className="text-sm text-muted-foreground">
                      {copy.reference}: {item.reference}
                    </Text>
                  ) : null}
                  {item.reason ? (
                    <Text className="rounded-lg bg-muted/40 px-3 py-2 text-sm leading-5">
                      {copy.reviewNote}: {item.reason}
                    </Text>
                  ) : null}
                  {renderReceipt(item.id)}
                </View>
              ))}
            </View>
          )}
          <Button variant="outline" disabled={refreshDisabled} onPress={onRefresh}>
            <Text>{copy.refresh}</Text>
          </Button>
        </CardContent>
      </Card>
    </View>
  );
}
