import type * as React from "react";
import { View } from "react-native";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { ManualPayment, ManualPaymentCopy } from "../types";
import { money } from "./format";
import { ManualHistoryPending } from "./manual-payment-pending";

/** The customer's transfer history: every top-up, its review state, and the refresh. */
export function ManualHistoryCard({
  copy,
  locale,
  items,
  historyPending,
  historyError,
  refreshDisabled,
  onRefresh,
  renderReceipt,
}: {
  readonly copy: ManualPaymentCopy;
  readonly locale: string;
  readonly items?: readonly ManualPayment[];
  readonly historyPending: boolean;
  readonly historyError: boolean;
  readonly refreshDisabled: boolean;
  readonly onRefresh: () => void;
  readonly renderReceipt: (id: string) => React.ReactNode;
}): React.JSX.Element {
  return (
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
  );
}
