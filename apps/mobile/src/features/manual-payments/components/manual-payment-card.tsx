import type * as React from "react";
import { View } from "react-native";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { ManualSummary, ManualPayment, ManualPaymentCopy } from "../types";
import { money } from "./format";
import { ManualHistoryPending } from "./manual-payment-pending";
import { ManualSummaryCard } from "./manual-summary-card";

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
  return (
    <View className="gap-5">
      <ManualSummaryCard
        copy={copy}
        locale={locale}
        summary={summary}
        summaryPending={summaryPending}
        readError={readError}
        showBalance={showBalance}
        opening={opening}
        openError={openError}
        onOpen={onOpen}
      />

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
