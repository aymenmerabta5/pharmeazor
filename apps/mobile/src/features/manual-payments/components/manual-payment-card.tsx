import * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import { ManualHistoryPending, ManualSummaryPending } from "./manual-payment-pending";
import type { ManualSummary, ManualPayment, ManualPaymentCopy } from "../types";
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
  readonly opening: boolean;
  readonly openError: boolean;
  readonly showBalance?: boolean;
  readonly onRefresh: () => void;
  readonly onOpen: () => Promise<void>;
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
  opening,
  openError,
  showBalance = true,
  onRefresh,
  onOpen,
}: ManualPaymentCardProps): React.JSX.Element {
  const money = (minor: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "DZD" }).format(minor / 100);
  return (
    <View className="gap-5">
      <Card>
        <CardHeader>
          <CardTitle>{copy.title}</CardTitle>
          <CardDescription>{copy.description}</CardDescription>
        </CardHeader>
        <CardContent className="gap-4">
          {readError ? (
            <Alert variant="destructive" accessibilityRole="alert">
              <AlertDescription>{copy.readFailed}</AlertDescription>
            </Alert>
          ) : null}
          {summaryPending ? <ManualSummaryPending showBalance={showBalance} /> : null}
          {summary ? (
            <>
              {showBalance ? (
                <View className="gap-1 rounded-xl border border-border/70 bg-muted/30 px-4 py-3">
                  <Text className="text-sm text-muted-foreground">{copy.balance}</Text>
                  <Text className="text-3xl font-semibold tabular-nums">
                    {money(summary.balanceMinor)}
                  </Text>
                  <Text className="text-sm leading-6 text-muted-foreground">
                    {copy.balanceHelp}
                  </Text>
                </View>
              ) : null}
              {summary.enabled ? (
                <>
                  <Text className="rounded-lg bg-muted p-4 text-sm leading-6">
                    {summary.receiverInstructions}
                  </Text>
                  <Text className="text-sm leading-6 text-muted-foreground">{copy.webHelp}</Text>
                  <Button disabled={opening} className="w-full" onPress={() => void onOpen()}>
                    <Text>{copy.openWeb}</Text>
                  </Button>
                </>
              ) : (
                <Alert>
                  <AlertDescription>{copy.unavailable}</AlertDescription>
                </Alert>
              )}
            </>
          ) : null}
          {openError ? (
            <Alert variant="destructive" accessibilityRole="alert">
              <AlertDescription>{copy.webUnavailable}</AlertDescription>
            </Alert>
          ) : null}
        </CardContent>
      </Card>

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
                      {money(item.amountMinor)}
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
                  {item.reason ? (
                    <Text className="rounded-lg bg-muted/40 px-3 py-2 text-sm leading-5">
                      {item.reason}
                    </Text>
                  ) : null}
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
