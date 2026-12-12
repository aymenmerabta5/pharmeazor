import type * as React from "react";
import { View } from "react-native";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/text";
import type { ManualSummary, ManualPaymentCopy } from "../types";
import { money } from "./format";
import { ManualSummaryPending } from "./manual-payment-pending";

/** The balance and transfer instructions for the manual top-up rail. */
export function ManualSummaryCard({
  copy,
  locale,
  summary,
  summaryPending,
  readError,
  showBalance,
}: {
  readonly copy: ManualPaymentCopy;
  readonly locale: string;
  readonly summary?: ManualSummary;
  readonly summaryPending: boolean;
  readonly readError: boolean;
  readonly showBalance: boolean;
}): React.JSX.Element {
  return (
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
                  {money(summary.balanceMinor, locale)}
                </Text>
                <Text className="text-sm leading-6 text-muted-foreground">{copy.balanceHelp}</Text>
              </View>
            ) : null}
            {summary.enabled ? (
              <Text className="rounded-lg bg-muted p-4 text-sm leading-6">
                {summary.receiverInstructions}
              </Text>
            ) : (
              <Alert>
                <AlertDescription>{copy.unavailable}</AlertDescription>
              </Alert>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
